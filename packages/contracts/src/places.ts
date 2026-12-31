import { z } from "zod";
import { FoodEntryLocationSchema, type FoodEntryLocation } from "./schemas";

export const PlaceCandidateSchema = z.object({
  placeId: z.string().min(1).max(256),
  name: z.string().trim().min(1).max(160),
  address: z.string().trim().min(1).max(240).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  distanceMeters: z.number().min(0).max(100_000).optional(),
});
export type PlaceCandidate = z.infer<typeof PlaceCandidateSchema>;

export const PlacesLookupStatusSchema = z.enum(["ok", "unavailable", "degraded"]);
export type PlacesLookupStatus = z.infer<typeof PlacesLookupStatusSchema>;

export const NearbyPlacesRequestSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  languageCode: z.string().trim().min(2).max(16).optional(),
});
export type NearbyPlacesRequest = z.infer<typeof NearbyPlacesRequestSchema>;

export const NearbyPlacesResponseSchema = z.object({
  ok: z.literal(true),
  status: PlacesLookupStatusSchema,
  bestMatch: PlaceCandidateSchema.nullable(),
  candidates: z.array(PlaceCandidateSchema).max(10),
});
export type NearbyPlacesResponse = z.infer<typeof NearbyPlacesResponseSchema>;

export const SearchPlacesRequestSchema = z.object({
  query: z.string().trim().min(1).max(120),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  languageCode: z.string().trim().min(2).max(16).optional(),
});
export type SearchPlacesRequest = z.infer<typeof SearchPlacesRequestSchema>;

export const SearchPlacesResponseSchema = z.object({
  ok: z.literal(true),
  status: PlacesLookupStatusSchema,
  candidates: z.array(PlaceCandidateSchema).max(10),
});
export type SearchPlacesResponse = z.infer<typeof SearchPlacesResponseSchema>;

export function placeCandidateToFoodEntryLocation(candidate: PlaceCandidate, resolvedAt: string): FoodEntryLocation {
  const parsed = FoodEntryLocationSchema.parse({
    placeId: candidate.placeId,
    name: candidate.name,
    ...(candidate.address !== undefined ? { address: candidate.address } : {}),
    ...(candidate.category !== undefined ? { category: candidate.category } : {}),
    ...(candidate.lat !== undefined ? { lat: candidate.lat } : {}),
    ...(candidate.lng !== undefined ? { lng: candidate.lng } : {}),
    source: "google-places",
    resolvedAt,
  });
  return parsed;
}

export function createManualFoodEntryLocation(name: string, resolvedAt?: string): FoodEntryLocation {
  return FoodEntryLocationSchema.parse({
    name,
    source: "manual",
    ...(resolvedAt !== undefined ? { resolvedAt } : {}),
  });
}
