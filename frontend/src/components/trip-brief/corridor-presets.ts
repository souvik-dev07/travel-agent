import type { components } from "../../../schema";

export type TransportMode = components["schemas"]["TransportMode"];

export interface DestinationItem {
  id: string;
  name: string;
  lat: number;
  lng: number;
  stayDays: number;
}

export interface CorridorPreset {
  id: string;
  label: string;
  origin: string;
  originLat: number;
  originLng: number;
  destinations: DestinationItem[];
}

export const CORRIDOR_PRESETS: CorridorPreset[] = [
  {
    id: "western-ghats",
    label: "Western Ghats (Bengaluru → Mysuru)",
    origin: "Bengaluru",
    originLat: 12.9716,
    originLng: 77.5946,
    destinations: [{ id: "1", name: "Mysuru", lat: 12.2958, lng: 76.6394, stayDays: 2 }],
  },
  {
    id: "rajasthan",
    label: "Rajasthan (Delhi → Jaipur → Pushkar)",
    origin: "Delhi",
    originLat: 28.6139,
    originLng: 77.209,
    destinations: [
      { id: "1", name: "Jaipur", lat: 26.9124, lng: 75.7873, stayDays: 2 },
      { id: "2", name: "Pushkar", lat: 26.4899, lng: 74.5511, stayDays: 1 },
    ],
  },
  {
    id: "konkan-coast",
    label: "Konkan Coast (Mumbai → Alibaug → Ratnagiri)",
    origin: "Mumbai",
    originLat: 19.076,
    originLng: 72.8777,
    destinations: [
      { id: "1", name: "Alibaug", lat: 18.6534, lng: 72.877, stayDays: 1 },
      { id: "2", name: "Ratnagiri", lat: 16.9902, lng: 73.312, stayDays: 2 },
    ],
  },
  {
    id: "darjeeling",
    label: "Darjeeling Foothills (Kolkata → Kurseong → Darjeeling)",
    origin: "Kolkata",
    originLat: 22.5726,
    originLng: 88.3639,
    destinations: [
      { id: "1", name: "Kurseong", lat: 26.8821, lng: 88.2789, stayDays: 1 },
      { id: "2", name: "Darjeeling", lat: 27.041, lng: 88.2663, stayDays: 3 },
    ],
  },
];

export function resolveInitialPreset(corridorParam: string | null): CorridorPreset {
  if (corridorParam === "rajasthan") return CORRIDOR_PRESETS[1];
  if (corridorParam === "konkan" || corridorParam === "konkan-coast") return CORRIDOR_PRESETS[2];
  if (corridorParam === "darjeeling") return CORRIDOR_PRESETS[3];
  return CORRIDOR_PRESETS[0];
}

export const TRANSPORT_MODE_OPTIONS: Array<{ value: TransportMode; label: string }> = [
  { value: "car_petrol", label: "Petrol Car / SUV" },
  { value: "motorcycle_petrol", label: "Motorcycle" },
  { value: "train", label: "Rail / Train" },
  { value: "bus", label: "Bus" },
  { value: "flight", label: "Flight" },
  { value: "walking", label: "Walking" },
  { value: "bicycle", label: "Bicycle" },
];

export const PREFERENCE_CHIPS: string[] = [
  "Tea estate walks",
  "Local cuisine",
  "Sunrise viewpoints",
  "Gentle walking pace",
  "Cultural & heritage visits",
  "Nature & birdwatching",
];

export const SAFETY_CONSTRAINT_CHIPS: string[] = [
  "daylight driving only",
  "paved roads only",
  "acclimatization staging",
];
