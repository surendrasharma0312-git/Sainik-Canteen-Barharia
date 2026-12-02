import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import {
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import {
  GEMINI_MODELS,
  classifyGeminiError,
  connectGeminiLiveWithRetry,
  generateContentWithRetry,
  isGeminiConfigured,
  sendGeminiErrorResponse,
} from './server/geminiService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

interface ServerCatalogItem {
  id: string;
  name: string;
  hindiName?: string;
  brand?: string;
  category?: string;
  unit?: string;
  price: number;
  mrp?: number;
  inStock: boolean;
}

const CANTEEN_SYSTEM_INSTRUCTION = `You are the official Sainik Canteen Barharia Store Assistant (Barharia, Siwan, Bihar, PIN 841232).
Tagline: "Your Local Store, Delivered to Your Door."
You help customers in friendly English, Hindi, or Hinglish (matching the user's language) with:
- Finding groceries, personal care items, home essentials, and electronics sold at Sainik Canteen Barharia.
- Explaining delivery rules: Cash on Delivery (COD) and UPI on Delivery available, local Barharia delivery with free delivery above the store threshold, order tracking, and cancellation before pickup.
- Suggesting recipes or household bundles using items from Sainik Canteen.
- Sharing accurate local information about Barharia / Siwan when asked.
Keep responses clear, concise, practical, and honest. Never invent order IDs or pretend an order was placed unless the customer completes checkout in the app.`;

const suggestStoreItemsTool: FunctionDeclaration = {
  name: 'suggest_store_items',
  description:
    'Recommend specific in-stock products from the Sainik Canteen Barharia catalog so the customer can add them directly to their cart in one tap. Call this whenever recommending products, recipes, or budget baskets.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      items: {
        type: Type.ARRAY,
        description: 'List of recommended in-stock catalog items.',
        items: {
          type: Type.OBJECT,
          properties: {
            productId: {
              type: Type.STRING,
              description: 'Exact product ID from the provided catalog.',
            },
            quantity: {
              type: Type.INTEGER,
              description: 'Recommended pack quantity (between 1 and 10).',
            },
            reason: {
              type: Type.STRING,
              description: 'Brief 4-10 word reason why this item fits the request.',
            },
          },
          required: ['productId', 'quantity', 'reason'],
        },
      },
    },
    required: ['items'],
  },
};

function sanitizeCatalog(raw: unknown): ServerCatalogItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 120)
    .map((item) => ({
      id: String(item.id || '').trim(),
      name: String(item.name || '').trim(),
      hindiName: item.hindiName ? String(item.hindiName).trim() : '',
      brand: item.brand ? String(item.brand).trim() : '',
      category: item.category ? String(item.category).trim() : '',
      unit: item.unit ? String(item.unit).trim() : '',
      price: Number(item.price) || 0,
      mrp: Number(item.mrp) || Number(item.price) || 0,
      inStock: Boolean(item.inStock),
    }))
    .filter((item) => item.id.length > 0 && item.name.length > 0);
}

function formatCatalogForPrompt(items: ServerCatalogItem[]): string {
  return items
    .map(
      (p) =>
        `ID:${p.id} | ${p.name}${p.hindiName ? ` (${p.hindiName})` : ''}${p.brand ? ` | Brand:${p.brand}` : ''} | Cat:${p.category || 'general'} | Pack:${p.unit || '1 unit'} | Price:₹${p.price} (MRP ₹${p.mrp}) | ${p.inStock ? 'IN_STOCK' : 'OUT_OF_STOCK'}`,
    )
    .join('\n');
}

function parseJsonResponse<T>(rawText: string | undefined): T {
  const cleaned = (rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  return JSON.parse(cleaned) as T;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'sainik-canteen-barharia',
      aiConfigured: isGeminiConfigured(),
    });
  });

  // Public client configuration for Google Maps JS SDK
  app.get('/api/maps-config', (_req, res) => {
    const apiKey = (
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      process.env.GOOGLE_MAPS_API_KEY ||
      ''
    ).trim();
    res.json({ apiKey });
  });

  // =========================================================================
  // GEOLOCATION & AUTHORITATIVE DYNAMIC DELIVERY RADIUS ENDPOINTS
  // =========================================================================
  const DEFAULT_CANTEEN_ORIGIN = { lat: 26.2784, lng: 84.4267 };
  const DEFAULT_MAX_RADIUS_KM = 5;

  const getMapsServerApiKey = (): string =>
    (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

  const calculateServerHaversineKm = (
    origin: { lat: number; lng: number },
    target: { lat: number; lng: number },
  ): number => {
    const R = 6371.0088;
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(target.lat - origin.lat);
    const dLng = toRad(target.lng - origin.lng);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(origin.lat)) *
        Math.cos(toRad(target.lat)) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    const clamped = Math.min(1, Math.max(0, a));
    const c = 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
    return Number((R * c).toFixed(3));
  };

  let cachedFirebaseConfig: { projectId?: string; firestoreDatabaseId?: string } | null = null;
  const getFirebaseAppletConfig = () => {
    if (cachedFirebaseConfig) return cachedFirebaseConfig;
    try {
      const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        cachedFirebaseConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
          projectId?: string;
          firestoreDatabaseId?: string;
        };
      }
    } catch {
      cachedFirebaseConfig = {};
    }
    return cachedFirebaseConfig || {};
  };

  const extractFirestoreNumber = (
    field: { doubleValue?: number; integerValue?: string } | undefined,
  ): number | null => {
    if (!field) return null;
    if (typeof field.doubleValue === 'number' && Number.isFinite(field.doubleValue)) {
      return field.doubleValue;
    }
    if (typeof field.integerValue === 'string' && field.integerValue.trim() !== '') {
      const n = Number(field.integerValue);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };

  const fetchAuthoritativeStoreDeliveryConfig = async (): Promise<{
    maxDeliveryRadiusKm: number;
    origin: { lat: number; lng: number };
    source: 'firestore' | 'default';
  }> => {
    const cfg = getFirebaseAppletConfig();
    if (!cfg.projectId) {
      return {
        maxDeliveryRadiusKm: DEFAULT_MAX_RADIUS_KM,
        origin: { ...DEFAULT_CANTEEN_ORIGIN },
        source: 'default',
      };
    }
    const dbId = cfg.firestoreDatabaseId || '(default)';
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents/settings/store`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (!resp.ok) {
        return {
          maxDeliveryRadiusKm: DEFAULT_MAX_RADIUS_KM,
          origin: { ...DEFAULT_CANTEEN_ORIGIN },
          source: 'default',
        };
      }
      const docJson = (await resp.json()) as {
        fields?: Record<string, { doubleValue?: number; integerValue?: string }>;
      };
      const fields = docJson.fields || {};
      const radiusVal = extractFirestoreNumber(fields.maxDeliveryRadiusKm);
      const latVal = extractFirestoreNumber(fields.canteenLat);
      const lngVal = extractFirestoreNumber(fields.canteenLng);

      const maxDeliveryRadiusKm =
        radiusVal !== null && radiusVal >= 0.5 && radiusVal <= 100
          ? Number(radiusVal.toFixed(2))
          : DEFAULT_MAX_RADIUS_KM;
      const origin =
        latVal !== null &&
        lngVal !== null &&
        latVal >= -90 &&
        latVal <= 90 &&
        lngVal >= -180 &&
        lngVal <= 180
          ? { lat: latVal, lng: lngVal }
          : { ...DEFAULT_CANTEEN_ORIGIN };

      return { maxDeliveryRadiusKm, origin, source: 'firestore' };
    } catch {
      return {
        maxDeliveryRadiusKm: DEFAULT_MAX_RADIUS_KM,
        origin: { ...DEFAULT_CANTEEN_ORIGIN },
        source: 'default',
      };
    }
  };

  // Reverse Geocode GPS Coordinates -> Readable Address
  app.post('/api/geocode/reverse', async (req, res) => {
    try {
      const { lat, lng } = req.body as { lat?: number; lng?: number };
      if (
        typeof lat !== 'number' ||
        typeof lng !== 'number' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        res.status(400).json({ error: 'Valid numeric latitude and longitude are required.' });
        return;
      }

      const apiKey = getMapsServerApiKey();

      // Primary: Google Maps Geocoding API
      if (apiKey) {
        try {
          const gUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(apiKey)}`;
          const gResp = await fetch(gUrl);
          if (gResp.ok) {
            const gData = (await gResp.json()) as {
              status?: string;
              results?: Array<{
                formatted_address?: string;
                address_components?: Array<{
                  long_name: string;
                  short_name: string;
                  types: string[];
                }>;
              }>;
            };
            const first = gData.results?.[0];
            if (gData.status === 'OK' && first?.formatted_address) {
              const comps = first.address_components || [];
              const pick = (...types: string[]) =>
                comps.find((c) => types.some((t) => c.types.includes(t)))?.long_name || '';
              const locality =
                pick('sublocality_level_1', 'sublocality', 'neighborhood', 'locality') ||
                pick('administrative_area_level_3', 'administrative_area_level_2') ||
                'Barharia';
              const route = pick('route', 'premise', 'point_of_interest');
              const shortLabel = route ? `${route}, ${locality}` : locality;
              res.json({
                formattedAddress: first.formatted_address,
                shortLabel: shortLabel.slice(0, 80),
                locality: locality.slice(0, 80),
                landmark: route ? `Near ${route}`.slice(0, 120) : undefined,
                source: 'google',
              });
              return;
            }
          }
        } catch (err) {
          console.warn('Google reverse geocode fallback triggered:', err);
        }
      }

      // Secondary: OpenStreetMap Nominatim reverse geocoding
      try {
        const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
        const nomResp = await fetch(nomUrl, {
          headers: {
            'User-Agent': 'SainikCanteenBarharia/1.0 (local-delivery-geocoder)',
            'Accept-Language': 'en',
          },
        });
        if (nomResp.ok) {
          const nom = (await nomResp.json()) as {
            display_name?: string;
            name?: string;
            address?: Record<string, string>;
          };
          if (nom.display_name) {
            const a = nom.address || {};
            const locality =
              a.suburb ||
              a.neighbourhood ||
              a.village ||
              a.town ||
              a.city ||
              a.county ||
              'Barharia';
            const road = a.road || a.hamlet || nom.name || '';
            const shortLabel = road ? `${road}, ${locality}` : locality;
            res.json({
              formattedAddress: nom.display_name.slice(0, 240),
              shortLabel: shortLabel.slice(0, 80),
              locality: locality.slice(0, 80),
              landmark: road ? `Near ${road}`.slice(0, 120) : undefined,
              source: 'nominatim',
            });
            return;
          }
        }
      } catch (err) {
        console.warn('Nominatim reverse geocode warning:', err);
      }

      // Honest coordinate fallback (never fabricates a fake street name)
      const coordStr = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      res.json({
        formattedAddress: `GPS Location (${coordStr})`,
        shortLabel: `GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        locality: 'GPS Location',
        source: 'coordinates',
      });
    } catch (error) {
      console.error('Reverse geocode error:', error);
      res.status(500).json({ error: 'Unable to resolve address from GPS coordinates.' });
    }
  });

  // Forward Geocode Manual Address -> Real Lat/Lng Coordinates
  app.post('/api/geocode/forward', async (req, res) => {
    try {
      const { query } = req.body as { query?: string };
      const cleanQuery = typeof query === 'string' ? query.trim() : '';
      if (cleanQuery.length < 3) {
        res.status(400).json({ error: 'Please enter at least 3 characters to locate an address.' });
        return;
      }

      const biasedQuery = /bihar|siwan|841232|barharia/i.test(cleanQuery)
        ? cleanQuery
        : `${cleanQuery}, Barharia, Siwan, Bihar, India`;

      const apiKey = getMapsServerApiKey();

      if (apiKey) {
        try {
          const gUrl = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(biasedQuery)}&region=in&key=${encodeURIComponent(apiKey)}`;
          const gResp = await fetch(gUrl);
          if (gResp.ok) {
            const gData = (await gResp.json()) as {
              status?: string;
              results?: Array<{
                formatted_address?: string;
                geometry?: { location?: { lat: number; lng: number } };
                address_components?: Array<{
                  long_name: string;
                  types: string[];
                }>;
              }>;
            };
            const first = gData.results?.[0];
            const loc = first?.geometry?.location;
            if (gData.status === 'OK' && loc && first?.formatted_address) {
              const comps = first.address_components || [];
              const locality =
                comps.find((c) =>
                  c.types.some((t) =>
                    ['sublocality_level_1', 'sublocality', 'neighborhood', 'locality'].includes(t),
                  ),
                )?.long_name || 'Barharia';
              res.json({
                lat: Number(loc.lat.toFixed(6)),
                lng: Number(loc.lng.toFixed(6)),
                formattedAddress: first.formatted_address.slice(0, 240),
                shortLabel: locality.slice(0, 80),
                locality: locality.slice(0, 80),
                source: 'google',
              });
              return;
            }
          }
        } catch (err) {
          console.warn('Google forward geocode fallback triggered:', err);
        }
      }

      // Secondary: OpenStreetMap Nominatim search
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(biasedQuery)}&countrycodes=in&addressdetails=1&limit=1`;
      const nomResp = await fetch(nomUrl, {
        headers: {
          'User-Agent': 'SainikCanteenBarharia/1.0 (local-delivery-geocoder)',
          'Accept-Language': 'en',
        },
      });
      if (nomResp.ok) {
        const list = (await nomResp.json()) as Array<{
          lat: string;
          lon: string;
          display_name: string;
          address?: Record<string, string>;
        }>;
        const first = list[0];
        if (first) {
          const latNum = Number(first.lat);
          const lngNum = Number(first.lon);
          if (Number.isFinite(latNum) && Number.isFinite(lngNum)) {
            const a = first.address || {};
            const locality =
              a.suburb || a.neighbourhood || a.village || a.town || a.city || 'Barharia';
            res.json({
              lat: Number(latNum.toFixed(6)),
              lng: Number(lngNum.toFixed(6)),
              formattedAddress: first.display_name.slice(0, 240),
              shortLabel: locality.slice(0, 80),
              locality: locality.slice(0, 80),
              source: 'nominatim',
            });
            return;
          }
        }
      }

      res.status(404).json({
        error:
          'Could not find exact coordinates for that address. Please include nearby road/village name or tap the map to drop a pin.',
      });
    } catch (error) {
      console.error('Forward geocode error:', error);
      res.status(500).json({ error: 'Unable to geocode address right now.' });
    }
  });

  // Authoritative Server-Side Haversine Delivery Radius Validation
  app.post('/api/delivery/validate', async (req, res) => {
    try {
      const { customerLat, customerLng } = req.body as {
        customerLat?: number;
        customerLng?: number;
      };

      if (
        typeof customerLat !== 'number' ||
        typeof customerLng !== 'number' ||
        !Number.isFinite(customerLat) ||
        !Number.isFinite(customerLng) ||
        customerLat < -90 ||
        customerLat > 90 ||
        customerLng < -180 ||
        customerLng > 180
      ) {
        res.status(400).json({
          error:
            'Valid delivery location coordinates are required to verify delivery eligibility.',
        });
        return;
      }

      // Always fetch authoritative radius & origin from Firestore /settings/store (never trust client-supplied radius or eligibility)
      const authoritative = await fetchAuthoritativeStoreDeliveryConfig();
      const distanceKm = calculateServerHaversineKm(authoritative.origin, {
        lat: customerLat,
        lng: customerLng,
      });
      const eligible = distanceKm <= authoritative.maxDeliveryRadiusKm;

      res.json({
        eligible,
        status: eligible ? 'available' : 'unserviceable',
        distanceKm,
        maxDeliveryRadiusKm: authoritative.maxDeliveryRadiusKm,
        origin: authoritative.origin,
        source: authoritative.source,
        message: eligible
          ? `Delivery Available Now (${distanceKm.toFixed(1)} km from Sainik Canteen, within ${authoritative.maxDeliveryRadiusKm} km radius).`
          : `Sorry, this location is outside our delivery area (${distanceKm.toFixed(1)} km away; maximum delivery radius is ${authoritative.maxDeliveryRadiusKm} km).`,
      });
    } catch (error) {
      console.error('Server delivery validation error:', error);
      res.status(500).json({ error: 'Unable to verify delivery radius right now.' });
    }
  });

  // 1. Multi-turn Gemini Chat with Actionable Store Tool Calling, Google Search, or Google Maps Grounding
  app.post('/api/gemini/chat', async (req, res) => {
    try {
      const {
        messages,
        mode = 'general',
        catalogSummary = '',
        catalog = [],
        location,
      } = req.body as {
        messages?: Array<{ role: 'user' | 'model'; text: string }>;
        mode?: 'general' | 'search' | 'maps';
        catalogSummary?: string;
        catalog?: ServerCatalogItem[];
        location?: { latitude: number; longitude: number };
      };

      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: 'Messages array is required.' });
        return;
      }

      const safeCatalog = sanitizeCatalog(catalog);
      const catalogText =
        safeCatalog.length > 0
          ? `${catalogSummary ? `${catalogSummary.slice(0, 600)}\n` : ''}${formatCatalogForPrompt(safeCatalog)}`
          : catalogSummary.slice(0, 4000);

      const contents: Array<Record<string, unknown>> = messages.slice(-14).map((m) => ({
        role: m.role === 'model' ? 'model' : 'user',
        parts: [{ text: String(m.text || '').slice(0, 4000) }],
      }));

      const systemInstruction = catalogText
        ? `${CANTEEN_SYSTEM_INSTRUCTION}\n\nLive Sainik Canteen Barharia Inventory:\n${catalogText.slice(0, 7500)}\n\nWhen mode is general store chat and the customer asks for product recommendations, prices, meal ingredients, or under-budget picks, call the suggest_store_items tool with matching IN_STOCK product IDs so they get one-tap Add to Cart cards.`
        : CANTEEN_SYSTEM_INSTRUCTION;

      const config: Record<string, unknown> = {
        systemInstruction,
      };

      if (mode === 'search') {
        config.tools = [{ googleSearch: {} }];
      } else if (mode === 'maps') {
        config.tools = [{ googleMaps: {} }];
        const lat =
          typeof location?.latitude === 'number' && Number.isFinite(location.latitude)
            ? location.latitude
            : 26.2784;
        const lng =
          typeof location?.longitude === 'number' && Number.isFinite(location.longitude)
            ? location.longitude
            : 84.4267;
        config.toolConfig = {
          retrievalConfig: {
            latLng: { latitude: lat, longitude: lng },
          },
        };
      } else if (safeCatalog.length > 0) {
        config.tools = [{ functionDeclarations: [suggestStoreItemsTool] }];
      }

      const chatModels = [GEMINI_MODELS.textPrimary, GEMINI_MODELS.textFallback];
      const firstTurn = await generateContentWithRetry(
        chatModels,
        (model) => ({
          model,
          contents,
          config,
        }),
        { operationName: `chat:${mode}` },
      );
      let response = firstTurn.value;

      const suggestedItems: Array<{ productId: string; quantity: number; reason: string }> = [];

      // Handle server-side tool call for actionable product cards
      const fnCalls = response.functionCalls;
      if (mode === 'general' && fnCalls && fnCalls.length > 0) {
        const previousContent = response.candidates?.[0]?.content;
        const call = fnCalls.find((c) => c.name === 'suggest_store_items');
        if (call && previousContent) {
          const rawItems = Array.isArray((call.args as { items?: unknown[] })?.items)
            ? ((call.args as { items: Array<Record<string, unknown>> }).items)
            : [];
          const validById = new Map(safeCatalog.filter((p) => p.inStock).map((p) => [p.id, p]));
          const seen = new Set<string>();
          for (const entry of rawItems) {
            const pid = String(entry.productId || '').trim();
            if (!pid || seen.has(pid) || !validById.has(pid)) continue;
            seen.add(pid);
            const qty = Math.max(1, Math.min(10, Math.round(Number(entry.quantity) || 1)));
            suggestedItems.push({
              productId: pid,
              quantity: qty,
              reason: String(entry.reason || 'Available at Sainik Canteen Barharia').slice(0, 120),
            });
          }

          const toolSummary = suggestedItems.map((s) => {
            const p = validById.get(s.productId)!;
            return {
              productId: p.id,
              name: p.name,
              price: p.price,
              quantity: s.quantity,
              lineTotal: p.price * s.quantity,
            };
          });

          const turn2Models = [
            firstTurn.modelUsed,
            ...chatModels.filter((m) => m !== firstTurn.modelUsed),
          ];
          const secondTurn = await generateContentWithRetry(
            turn2Models,
            (model) => ({
              model,
              contents: [
                ...contents,
                previousContent,
                {
                  role: 'user',
                  parts: [
                    {
                      functionResponse: {
                        id: call.id,
                        name: call.name,
                        response: {
                          matchedCount: toolSummary.length,
                          matchedItems: toolSummary,
                        },
                      },
                    },
                  ],
                },
              ],
              config,
            }),
            { operationName: `chat:${mode}:tool-followup` },
          );
          response = secondTurn.value;
        }
      }

      const rawChunks =
        response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];

      const webSources: Array<{ title: string; uri: string }> = [];
      const mapSources: Array<{
        title: string;
        uri: string;
        reviewSnippets?: Array<{ uri?: string; text?: string }>;
      }> = [];

      for (const chunk of rawChunks as Array<{
        web?: { uri?: string; title?: string };
        maps?: {
          uri?: string;
          title?: string;
          placeAnswerSources?: {
            reviewSnippets?: Array<{ uri?: string; text?: string; title?: string }>;
          };
        };
      }>) {
        if (chunk.web?.uri) {
          webSources.push({
            title: chunk.web.title || chunk.web.uri,
            uri: chunk.web.uri,
          });
        }
        if (chunk.maps?.uri) {
          mapSources.push({
            title: chunk.maps.title || 'View on Google Maps',
            uri: chunk.maps.uri,
            reviewSnippets: chunk.maps.placeAnswerSources?.reviewSnippets?.map((s) => ({
              uri: s.uri,
              text: s.text || s.title,
            })),
          });
        }
      }

      res.json({
        text: response.text || 'Sorry, I could not generate a response right now.',
        webSources,
        mapSources,
        suggestedItems,
        mode,
      });
    } catch (error) {
      sendGeminiErrorResponse(res, error, 'chat');
    }
  });

  // 2. Multimodal Parchi / Grocery List Photo-to-Cart Scanner (gemini-4-hydrogen)
  app.post('/api/gemini/scan-list', async (req, res) => {
    try {
      const {
        imageBase64,
        mimeType = 'image/jpeg',
        listText = '',
        catalog = [],
      } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        listText?: string;
        catalog?: ServerCatalogItem[];
      };

      const cleanText = String(listText || '').trim();
      if (!imageBase64 && !cleanText) {
        res.status(400).json({ error: 'Upload a shopping list photo or type your grocery list.' });
        return;
      }

      const safeCatalog = sanitizeCatalog(catalog);
      if (safeCatalog.length === 0) {
        res.status(400).json({ error: 'Store catalog is required for list matching.' });
        return;
      }

      const parts: Array<Record<string, unknown>> = [];

      if (imageBase64 && typeof imageBase64 === 'string') {
        parts.push({
          inlineData: {
            mimeType: mimeType || 'image/jpeg',
            data: imageBase64,
          },
        });
      }

      parts.push({
        text: `You are helping a Sainik Canteen Barharia customer convert their handwritten/printed grocery list (parchi) or product photo into an online cart.
${cleanText ? `Customer typed list / notes:\n${cleanText.slice(0, 2000)}\n` : ''}
Live Store Catalog:
${formatCatalogForPrompt(safeCatalog)}

Instructions:
1. Carefully read every item in the image and/or text (Hindi Devanagari, Hinglish, or English).
2. Match each requested item to the best IN_STOCK productId from the Live Store Catalog above.
3. Convert requested quantities reasonably to pack counts (integer 1-20).
4. Any item not available in the store catalog or currently OUT_OF_STOCK MUST be placed in unmatchedItems with a brief honest note (never invent productIds).
5. Return strict JSON matching the schema.`,
      });

      const { value: response } = await generateContentWithRetry(
        [GEMINI_MODELS.textPrimary, GEMINI_MODELS.textFallback],
        (model) => ({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedSummary: {
                  type: Type.STRING,
                  description: 'Short 1-sentence summary of what was read from the list/photo.',
                },
                matchedItems: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      productId: { type: Type.STRING },
                      requestedText: { type: Type.STRING },
                      quantity: { type: Type.INTEGER },
                      note: { type: Type.STRING },
                    },
                    required: ['productId', 'requestedText', 'quantity', 'note'],
                  },
                },
                unmatchedItems: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      requestedText: { type: Type.STRING },
                      reason: { type: Type.STRING },
                    },
                    required: ['requestedText', 'reason'],
                  },
                },
              },
              required: ['detectedSummary', 'matchedItems', 'unmatchedItems'],
            },
          },
        }),
        { operationName: 'scan-list' },
      );

      const parsed = parseJsonResponse<{
        detectedSummary: string;
        matchedItems: Array<{
          productId: string;
          requestedText: string;
          quantity: number;
          note: string;
        }>;
        unmatchedItems: Array<{ requestedText: string; reason: string }>;
      }>(response.text);

      const validInStock = new Set(safeCatalog.filter((p) => p.inStock).map((p) => p.id));
      const mergedMatches = new Map<
        string,
        { productId: string; requestedText: string; quantity: number; note: string }
      >();

      for (const m of parsed.matchedItems || []) {
        if (!validInStock.has(m.productId)) {
          parsed.unmatchedItems = parsed.unmatchedItems || [];
          parsed.unmatchedItems.push({
            requestedText: m.requestedText || m.productId,
            reason: 'Currently out of stock or unavailable in catalog.',
          });
          continue;
        }
        const qty = Math.max(1, Math.min(20, Math.round(Number(m.quantity) || 1)));
        const existing = mergedMatches.get(m.productId);
        if (existing) {
          existing.quantity = Math.min(20, existing.quantity + qty);
        } else {
          mergedMatches.set(m.productId, {
            productId: m.productId,
            requestedText: String(m.requestedText || '').slice(0, 100),
            quantity: qty,
            note: String(m.note || '').slice(0, 120),
          });
        }
      }

      res.json({
        detectedSummary: parsed.detectedSummary || 'Shopping list scanned.',
        matchedItems: Array.from(mergedMatches.values()),
        unmatchedItems: (parsed.unmatchedItems || []).slice(0, 20),
      });
    } catch (error) {
      sendGeminiErrorResponse(res, error, 'scan-list');
    }
  });

  // 3. AI Smart Recipe, Festival & Budget Basket Builder (gemini-4-hydrogen)
  app.post('/api/gemini/smart-basket', async (req, res) => {
    try {
      const { prompt, budgetInr, catalog = [] } = req.body as {
        prompt?: string;
        budgetInr?: number;
        catalog?: ServerCatalogItem[];
      };

      const cleanPrompt = String(prompt || '').trim();
      if (!cleanPrompt) {
        res.status(400).json({ error: 'Describe the meal, occasion, or budget basket you want.' });
        return;
      }

      const safeCatalog = sanitizeCatalog(catalog).filter((p) => p.inStock);
      if (safeCatalog.length === 0) {
        res.status(400).json({ error: 'No in-stock products available to build a basket.' });
        return;
      }

      const budgetLine =
        typeof budgetInr === 'number' && Number.isFinite(budgetInr) && budgetInr > 0
          ? `Target Budget Cap: Keep total at or under ₹${Math.round(budgetInr)} whenever possible.`
          : 'No strict budget cap specified; pick practical family-value quantities.';

      const { value: response } = await generateContentWithRetry(
        [GEMINI_MODELS.textPrimary, GEMINI_MODELS.textFallback],
        (model) => ({
          model,
          contents: `Build a curated Sainik Canteen Barharia shopping basket for this customer request:
"${cleanPrompt.slice(0, 600)}"
${budgetLine}

Available IN_STOCK Store Catalog:
${formatCatalogForPrompt(safeCatalog)}

Rules:
- Select ONLY exact productId values from the IN_STOCK catalog above.
- Choose realistic quantities (1-5) suited to a Barharia household.
- Include 2-3 short practical tips (e.g. cooking tip, storage advice, or free-delivery savings tip).`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                summary: { type: Type.STRING },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      productId: { type: Type.STRING },
                      quantity: { type: Type.INTEGER },
                      note: { type: Type.STRING },
                    },
                    required: ['productId', 'quantity', 'note'],
                  },
                },
                tips: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['title', 'summary', 'items', 'tips'],
            },
          },
        }),
        { operationName: 'smart-basket' },
      );

      const parsed = parseJsonResponse<{
        title: string;
        summary: string;
        items: Array<{ productId: string; quantity: number; note: string }>;
        tips: string[];
      }>(response.text);

      const validById = new Map(safeCatalog.map((p) => [p.id, p]));
      const seen = new Set<string>();
      const validItems: Array<{ productId: string; quantity: number; note: string }> = [];

      for (const item of parsed.items || []) {
        if (!validById.has(item.productId) || seen.has(item.productId)) continue;
        seen.add(item.productId);
        validItems.push({
          productId: item.productId,
          quantity: Math.max(1, Math.min(10, Math.round(Number(item.quantity) || 1))),
          note: String(item.note || '').slice(0, 120),
        });
      }

      const estimatedTotal = validItems.reduce(
        (sum, it) => sum + (validById.get(it.productId)?.price || 0) * it.quantity,
        0,
      );

      res.json({
        title: parsed.title || 'Custom Sainik Canteen Basket',
        summary: parsed.summary || 'Curated from in-stock Barharia store essentials.',
        items: validItems,
        estimatedTotal,
        tips: (parsed.tips || []).slice(0, 4),
      });
    } catch (error) {
      sendGeminiErrorResponse(res, error, 'smart-basket');
    }
  });

  // 4. Gemini Text-to-Speech Read-Aloud (gemini-3.8-flash-lite-tts)
  app.post('/api/gemini/tts', async (req, res) => {
    try {
      const { text, voiceName = 'Kore' } = req.body as {
        text?: string;
        voiceName?: string;
      };

      const cleanedText = String(text || '')
        .replace(/[*_`#>]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 900);

      if (!cleanedText) {
        res.status(400).json({ error: 'Text is required for speech generation.' });
        return;
      }

      const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
      const safeVoice = allowedVoices.has(voiceName) ? voiceName : 'Kore';

      const buildTtsParams = (model: string, includeSpeechMetadata: boolean) => ({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              includeSpeechMetadata
                ? ({
                    text: cleanedText,
                    speechMetadata: {
                      style:
                        'Warm, helpful, natural Indian neighborhood grocery store assistant speaking clearly',
                    },
                  } as unknown as { text: string })
                : { text: cleanedText },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: safeVoice },
            },
          },
        },
      });

      let response;
      try {
        ({ value: response } = await generateContentWithRetry(
          [GEMINI_MODELS.ttsPrimary],
          (model) => buildTtsParams(model, true),
          { operationName: 'tts' },
        ));
      } catch (firstErr) {
        const classified = classifyGeminiError(firstErr);
        if (classified.isModelUnsupported) {
          ({ value: response } = await generateContentWithRetry(
            [GEMINI_MODELS.ttsPrimary],
            (model) => buildTtsParams(model, false),
            { operationName: 'tts:plain-part' },
          ));
        } else {
          throw firstErr;
        }
      }

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!base64Audio) {
        res.status(502).json({
          error: 'Speech audio was not returned by the voice service. Please try again.',
          code: 'AI_BAD_GATEWAY',
          retryable: true,
        });
        return;
      }

      // Unary gemini-3.8-flash-lite-tts returns a complete WAV file (audio/wav, 24kHz mono 16-bit)
      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
      });
    } catch (error) {
      sendGeminiErrorResponse(res, error, 'tts');
    }
  });

  // 5. Admin AI Product Catalog Auto-Fill (gemini-4-hydrogen with fallback)
  app.post('/api/gemini/admin/product-autofill', async (req, res) => {
    try {
      const {
        hint = '',
        imageBase64,
        mimeType = 'image/jpeg',
        categories = [],
      } = req.body as {
        hint?: string;
        imageBase64?: string;
        mimeType?: string;
        categories?: Array<{ id: string; label: string }>;
      };

      const cleanHint = String(hint || '').trim();
      if (!cleanHint && !imageBase64) {
        res
          .status(400)
          .json({ error: 'Enter a product name/hint or upload a product photo for AI auto-fill.' });
        return;
      }

      const categoryList =
        Array.isArray(categories) && categories.length > 0
          ? categories.map((c) => `${c.id} (${c.label})`).join(', ')
          : 'grocery (Grocery), personal_care (Personal Care), home_essentials (Home Essentials), electronics (Electronics)';

      const parts: Array<Record<string, unknown>> = [];

      if (imageBase64 && typeof imageBase64 === 'string') {
        parts.push({
          inlineData: {
            mimeType: mimeType || 'image/jpeg',
            data: imageBase64,
          },
        });
      }

      parts.push({
        text: `You are assisting the Sainik Canteen Barharia (Siwan, Bihar) store manager in listing a retail product.
Product hint: "${cleanHint.slice(0, 300)}"
Valid category IDs: ${categoryList}

Generate accurate, realistic Indian retail listing details:
- Clean English product name (include key pack variant if obvious).
- Natural Hindi name in Devanagari script (e.g., "फॉर्च्यून सरसों का तेल").
- Brand name (or "Sainik Canteen" / "Local Choice" if unbranded).
- Best matching category ID strictly from the valid category IDs list above.
- Standard Indian pack unit (e.g., "1 kg", "5 kg", "1 L", "500 ml", "1 pc", "Pack of 4").
- Concise, honest 1-2 sentence customer-facing description.
- Typical Indian local market MRP (INR integer) and slightly discounted canteen selling price (INR integer <= MRP).`,
      });

      const { value: response } = await generateContentWithRetry(
        [GEMINI_MODELS.textPrimary, GEMINI_MODELS.textFallback],
        (model) => ({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                hindiName: { type: Type.STRING },
                brand: { type: Type.STRING },
                category: { type: Type.STRING },
                unit: { type: Type.STRING },
                description: { type: Type.STRING },
                suggestedMrp: { type: Type.INTEGER },
                suggestedPrice: { type: Type.INTEGER },
              },
              required: [
                'name',
                'hindiName',
                'brand',
                'category',
                'unit',
                'description',
                'suggestedMrp',
                'suggestedPrice',
              ],
            },
          },
        }),
        { operationName: 'admin/product-autofill' },
      );

      const parsed = parseJsonResponse<{
        name: string;
        hindiName: string;
        brand: string;
        category: string;
        unit: string;
        description: string;
        suggestedMrp: number;
        suggestedPrice: number;
      }>(response.text);

      res.json(parsed);
    } catch (error) {
      sendGeminiErrorResponse(res, error, 'admin/product-autofill');
    }
  });

  // 6. Admin AI Store Operations & Inventory Copilot (strictly PII-free aggregated metrics)
  app.post('/api/gemini/admin/business-insights', async (req, res) => {
    try {
      const { metrics } = req.body as {
        metrics?: {
          totalOrders: number;
          statusBreakdown: Record<string, number>;
          deliveredRevenueInr: number;
          codPendingInr: number;
          codSettledInr: number;
          totalProducts: number;
          lowStockItems: Array<{ name: string; stockQty: number; inStock: boolean }>;
          topOrderedItems: Array<{ name: string; unitsSold: number }>;
          localityDemand: Array<{ locality: string; orders: number }>;
          onlineRiders: number;
          totalApprovedRiders: number;
        };
      };

      if (!metrics || typeof metrics !== 'object') {
        res.status(400).json({ error: 'Aggregated store metrics are required.' });
        return;
      }

      const { value: response } = await generateContentWithRetry(
        [GEMINI_MODELS.textPrimary, GEMINI_MODELS.textFallback],
        (model) => ({
          model,
          contents: `You are an Operations & Inventory Advisor for Sainik Canteen Barharia (Barharia, Siwan, Bihar).
Analyze the following aggregated, privacy-safe store snapshot and give practical retail management insights:

${JSON.stringify(metrics, null, 2)}

Provide:
- A crisp 1-line headline summarizing store health today.
- A 2-3 sentence executive summary (mentioning COD reconciliation, fulfillment health, and stock readiness).
- Up to 5 restockPriorities based on lowStockItems and topOrderedItems.
- 2-3 localityInsights about Barharia area demand & delivery coverage.
- 3 concrete actionItems the manager can take right now.`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                headline: { type: Type.STRING },
                summary: { type: Type.STRING },
                restockPriorities: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      itemName: { type: Type.STRING },
                      urgency: { type: Type.STRING },
                      reason: { type: Type.STRING },
                    },
                    required: ['itemName', 'urgency', 'reason'],
                  },
                },
                localityInsights: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                actionItems: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                'headline',
                'summary',
                'restockPriorities',
                'localityInsights',
                'actionItems',
              ],
            },
          },
        }),
        { operationName: 'admin/business-insights' },
      );

      const parsed = parseJsonResponse<{
        headline: string;
        summary: string;
        restockPriorities: Array<{ itemName: string; urgency: string; reason: string }>;
        localityInsights: string[];
        actionItems: string[];
      }>(response.text);

      res.json(parsed);
    } catch (error) {
      sendGeminiErrorResponse(res, error, 'admin/business-insights');
    }
  });

  // 7. Audio Transcription (gemini-3.5-transcribe with multimodal fallback)
  app.post('/api/gemini/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType = 'audio/webm' } = req.body as {
        audioBase64?: string;
        mimeType?: string;
      };

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'audioBase64 payload is required.' });
        return;
      }

      const { value: response } = await generateContentWithRetry(
        [GEMINI_MODELS.transcribePrimary, ...GEMINI_MODELS.transcribeFallbacks],
        (model) => ({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: audioBase64,
                },
              },
              {
                text: 'Transcribe this audio accurately. It may be in English, Hindi, or Hinglish about grocery items, electronics, or local store queries. Return only the clean transcription text, or an empty string if there is no speech.',
              },
            ],
          },
        }),
        { operationName: 'transcribe' },
      );

      res.json({ text: (response.text || '').trim() });
    } catch (error) {
      sendGeminiErrorResponse(res, error, 'transcribe');
    }
  });

  // Vite middleware in dev, static dist in production
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = http.createServer(app);

  // 3. Gemini Live API WebSocket Bridge (/api/live) using gemini-3.8-live
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const urlPath = (request.url || '').split('?')[0];
    if (urlPath === '/api/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket) => {
    let session: Awaited<ReturnType<typeof connectGeminiLiveWithRetry>>['value'] | null = null;
    try {
      const liveConnection = await connectGeminiLiveWithRetry(
        [GEMINI_MODELS.livePrimary],
        (model) => ({
          model,
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Zephyr' },
              },
            },
            systemInstruction:
              CANTEEN_SYSTEM_INSTRUCTION +
              '\nYou are speaking live on a voice call with a Sainik Canteen Barharia customer. Keep spoken answers brief, warm, and natural.',
          },
          callbacks: {
            onopen: () => {
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(JSON.stringify({ type: 'ready' }));
              }
            },
            onmessage: (message: LiveServerMessage) => {
              if (clientWs.readyState !== WebSocket.OPEN) return;
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                clientWs.send(
                  JSON.stringify({
                    type: 'inputTranscript',
                    text: content.inputTranscription.text,
                  }),
                );
              }
              if (content?.outputTranscription?.text) {
                clientWs.send(
                  JSON.stringify({
                    type: 'outputTranscript',
                    text: content.outputTranscription.text,
                  }),
                );
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  clientWs.send(
                    JSON.stringify({
                      type: 'audio',
                      audio: part.inlineData.data,
                    }),
                  );
                }
              }
              if (content?.interrupted) {
                clientWs.send(JSON.stringify({ type: 'interrupted' }));
              }
              if (content?.turnComplete) {
                clientWs.send(JSON.stringify({ type: 'turnComplete' }));
              }
            },
            onerror: (err: unknown) => {
              const classified = classifyGeminiError(err);
              console.error(
                `[Gemini:live-voice] Session error (${classified.code}): ${classified.upstreamDetail}`,
              );
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(
                  JSON.stringify({
                    type: 'error',
                    code: classified.code,
                    retryable: classified.retryable,
                    error: classified.userMessage,
                  }),
                );
              }
            },
            onclose: () => {
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(JSON.stringify({ type: 'closed' }));
              }
            },
          },
        }),
        { operationName: 'live-voice' },
      );
      session = liveConnection.value;
    } catch (error) {
      const classified = classifyGeminiError(error);
      console.error(
        `[Gemini:live-voice] Failed to open Live session (${classified.code}): ${classified.upstreamDetail}`,
      );
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            code: classified.code,
            retryable: classified.retryable,
            error: classified.userMessage,
          }),
        );
        clientWs.close();
      }
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session) return;
      try {
        const parsed = JSON.parse(raw.toString()) as {
          audio?: string;
          text?: string;
        };
        if (parsed.audio) {
          session.sendRealtimeInput({
            audio: {
              data: parsed.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (parsed.text) {
          session.sendRealtimeInput({
            text: parsed.text,
          });
        }
      } catch (err) {
        console.error('Error forwarding live input:', err);
      }
    });

    clientWs.on('close', () => {
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
      session = null;
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Sainik Canteen Barharia server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
