import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import {
  API_VERSION_UNSUPPORTED_MESSAGE,
  createManualFoodEntryLocation,
  placeCandidateToFoodEntryLocation,
  type FoodEntryLocation,
  type PlaceCandidate,
  type PlacesLookupStatus,
} from "@diana/contracts";
import { readGrantedForegroundCoords } from "@/lib/foodLocationCapture";
import { fetchNearbyPlaces, searchPlaces, type PlacesClientErrorCode } from "@/lib/placesClient";
import { Badge, Button, Card, Icon, Tappable, Text, TextField, radius, space, themedStyles, useColors } from "@/ui";
import { formatDistanceMeters, formatPlaceCategory } from "./locationDisplayHelpers";

export type PlacePickerModalProps = {
  currentLocation?: FoodEntryLocation;
  allowDeviceLocation: boolean;
  onSelect: (location: FoodEntryLocation | undefined) => void;
  onClose: () => void;
};

type Coords = { lat: number; lng: number };
type NoticeState = { tone: "warning" | "neutral"; text: string } | null;

const QUICK_PLACE_LABELS = ["Home", "Office"] as const;
const SEARCH_DEBOUNCE_MS = 350;
const MAX_PLACE_NAME_LENGTH = 160;

function sourceBadgeLabel(source: FoodEntryLocation["source"]): string {
  switch (source) {
    case "google-places":
      return "Google Places";
    case "reverse-geocode":
      return "Nearby";
    case "manual":
      return "Custom";
  }
}

function noticeForClientError(code: PlacesClientErrorCode, message: string): NoticeState {
  switch (code) {
    case "api_version_unsupported":
      return { tone: "warning", text: message || API_VERSION_UNSUPPORTED_MESSAGE };
    case "unauthenticated":
      return {
        tone: "neutral",
        text: "Sign in to search Google Places. You can still pick a quick label or enter a custom place.",
      };
    case "network":
      return {
        tone: "neutral",
        text: "You appear to be offline. You can still pick a quick label or enter a custom place.",
      };
    case "error":
      return {
        tone: "neutral",
        text: "Google Places is temporarily unavailable. You can still enter a custom place.",
      };
  }
}

function noticeForLookupStatus(status: PlacesLookupStatus): NoticeState {
  if (status === "unavailable") {
    return {
      tone: "neutral",
      text: "Google Places search is not configured on this server. You can still enter a custom place.",
    };
  }
  if (status === "degraded") {
    return {
      tone: "neutral",
      text: "Google Places is temporarily unavailable. You can still enter a custom place.",
    };
  }
  return null;
}

const useSt = themedStyles((c) => ({
  scroll: {
    flexShrink: 1,
    minHeight: 0,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.xl,
    gap: space.md,
  },
  currentCard: {
    gap: space.sm,
  },
  currentHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  currentTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  currentNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  currentActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  section: {
    gap: space.xs,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  chipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  noticeBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  noticeBoxWarning: {
    borderColor: c.warning,
    backgroundColor: c.warningBg,
  },
  customActionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  candidateList: {
    gap: space.xs,
  },
  candidateRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  candidateRowActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  candidateInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  candidateMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
  },
  loadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.sm,
  },
}));

export function PlacePickerModal({ currentLocation, allowDeviceLocation, onSelect, onClose }: PlacePickerModalProps) {
  const st = useSt();
  const colors = useColors();

  const [query, setQuery] = useState("");
  const [biasCoords, setBiasCoords] = useState<Coords | null>(() =>
    currentLocation?.lat !== undefined && currentLocation?.lng !== undefined
      ? { lat: currentLocation.lat, lng: currentLocation.lng }
      : null,
  );
  const [nearbyLoading, setNearbyLoading] = useState(true);
  const [nearbyCandidates, setNearbyCandidates] = useState<PlaceCandidate[]>([]);
  const [nearbyNotice, setNearbyNotice] = useState<NoticeState>(null);

  const [searchLoading, setSearchLoading] = useState(false);
  const [searchCandidates, setSearchCandidates] = useState<PlaceCandidate[]>([]);
  const [searchNotice, setSearchNotice] = useState<NoticeState>(null);
  const searchSeqRef = useRef(0);

  // Load nearby places when opened (using existing entry coords or device GPS only when opted in).
  useEffect(() => {
    let cancelled = false;

    const loadNearby = async () => {
      setNearbyLoading(true);
      setNearbyNotice(null);

      let coords: Coords | null =
        currentLocation?.lat !== undefined && currentLocation?.lng !== undefined
          ? { lat: currentLocation.lat, lng: currentLocation.lng }
          : null;

      if (!coords && allowDeviceLocation) {
        coords = await readGrantedForegroundCoords();
      }
      if (cancelled) return;

      if (!coords) {
        setBiasCoords(null);
        setNearbyCandidates([]);
        setNearbyLoading(false);
        return;
      }

      setBiasCoords(coords);
      const result = await fetchNearbyPlaces({ lat: coords.lat, lng: coords.lng });
      if (cancelled) return;

      if (!result.ok) {
        setNearbyCandidates([]);
        setNearbyNotice(noticeForClientError(result.code, result.message));
        setNearbyLoading(false);
        return;
      }

      const list: PlaceCandidate[] = [];
      const seenIds = new Set<string>();
      if (result.data.bestMatch) {
        seenIds.add(result.data.bestMatch.placeId);
        list.push(result.data.bestMatch);
      }
      for (const candidate of result.data.candidates) {
        if (seenIds.has(candidate.placeId)) continue;
        seenIds.add(candidate.placeId);
        list.push(candidate);
      }

      setNearbyCandidates(list);
      setNearbyNotice(noticeForLookupStatus(result.data.status));
      setNearbyLoading(false);
    };

    void loadNearby();
    return () => {
      cancelled = true;
    };
  }, [currentLocation?.lat, currentLocation?.lng, allowDeviceLocation]);

  const handleQueryChange = (nextQuery: string) => {
    const capped = nextQuery.slice(0, MAX_PLACE_NAME_LENGTH);
    setQuery(capped);
    const nextTrimmed = capped.trim();
    if (nextTrimmed.length < 2) {
      setSearchLoading(false);
      setSearchCandidates([]);
      setSearchNotice(null);
    } else {
      setSearchLoading(true);
      setSearchNotice(null);
    }
  };

  // Debounced Google Places text search.
  const trimmedQuery = query.trim();
  useEffect(() => {
    searchSeqRef.current += 1;
    const seq = searchSeqRef.current;

    if (trimmedQuery.length < 2) {
      return;
    }

    const timer = setTimeout(() => {
      void (async () => {
        setSearchLoading(true);
        setSearchNotice(null);
        const result = await searchPlaces({
          query: trimmedQuery,
          ...(biasCoords ? { lat: biasCoords.lat, lng: biasCoords.lng } : {}),
        });
        if (searchSeqRef.current !== seq) return;

        if (!result.ok) {
          setSearchCandidates([]);
          setSearchNotice(noticeForClientError(result.code, result.message));
          setSearchLoading(false);
          return;
        }

        setSearchCandidates(result.data.candidates);
        setSearchNotice(noticeForLookupStatus(result.data.status));
        setSearchLoading(false);
      })();
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [trimmedQuery, biasCoords]);

  const handleSelectManual = (label: string) => {
    const cleaned = label.trim().slice(0, MAX_PLACE_NAME_LENGTH).trim();
    if (!cleaned) return;
    onSelect(createManualFoodEntryLocation(cleaned, new Date().toISOString()));
    onClose();
  };

  const handleSelectCandidate = (candidate: PlaceCandidate) => {
    onSelect(placeCandidateToFoodEntryLocation(candidate, new Date().toISOString()));
    onClose();
  };

  const handleRemove = () => {
    onSelect(undefined);
    onClose();
  };

  const renderCandidateRow = (candidate: PlaceCandidate) => {
    const isSelected = Boolean(currentLocation?.placeId && currentLocation.placeId === candidate.placeId);
    const categoryLabel = formatPlaceCategory(candidate.category);
    const subtitleParts = [categoryLabel, candidate.address].filter((p): p is string => Boolean(p));
    const distanceLabel = formatDistanceMeters(candidate.distanceMeters);

    return (
      <Tappable
        key={candidate.placeId}
        label={`Select ${candidate.name}${distanceLabel ? `, ${distanceLabel}` : ""}`}
        selected={isSelected}
        onPress={() => handleSelectCandidate(candidate)}
        style={[st.candidateRow, isSelected ? st.candidateRowActive : null]}
      >
        <View style={st.candidateInfo}>
          <Text variant="bodyStrong" color={isSelected ? "primary" : "text"} numberOfLines={1}>
            {candidate.name}
          </Text>
          {subtitleParts.length > 0 ? (
            <Text variant="caption" color="textMuted" numberOfLines={1}>
              {subtitleParts.join(" · ")}
            </Text>
          ) : null}
        </View>
        <View style={st.candidateMeta}>
          {distanceLabel ? (
            <Text variant="caption" color="textMuted" tabular>
              {distanceLabel}
            </Text>
          ) : null}
          {isSelected ? <Icon name="check" size={16} color="primary" /> : null}
        </View>
      </Tappable>
    );
  };

  const isSearching = trimmedQuery.length > 0;
  const activeNotice = isSearching ? searchNotice : nearbyNotice;

  return (
    <ScrollView style={st.scroll} contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
      {currentLocation ? (
        <Card tone="muted" style={st.currentCard}>
          <View style={st.currentHeader}>
            <View style={st.currentTitleWrap}>
              <View style={st.currentNameRow}>
                <Icon name="location" size={16} color="primary" />
                <Text variant="bodyStrong" color="text" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {currentLocation.name}
                </Text>
              </View>
              {currentLocation.address ? (
                <Text variant="caption" color="textMuted" numberOfLines={2}>
                  {currentLocation.address}
                </Text>
              ) : null}
            </View>
            <Badge label={sourceBadgeLabel(currentLocation.source)} tone="neutral" />
          </View>
          <View style={st.currentActions}>
            <Text variant="caption" color="textMuted">
              Current place
            </Text>
            <Button title="Remove" icon="trash" variant="outline" size="sm" onPress={handleRemove} />
          </View>
        </Card>
      ) : null}

      <View style={st.section}>
        <Text variant="smallStrong" color="textMuted">
          QUICK LABELS
        </Text>
        <View style={st.chipRow}>
          {QUICK_PLACE_LABELS.map((label) => {
            const active = currentLocation?.name.trim().toLowerCase() === label.toLowerCase();
            return (
              <Tappable
                key={label}
                label={`Set location to ${label}`}
                selected={active}
                onPress={() => handleSelectManual(label)}
                style={[st.chip, active ? st.chipActive : null]}
              >
                <Icon name="location" size={14} color={active ? "primary" : "textMuted"} />
                <Text variant="smallStrong" color={active ? "primary" : "textBody"}>
                  {label}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <TextField
        label="Search or custom place"
        value={query}
        onChangeText={handleQueryChange}
        placeholder="Search restaurants, cafes, or type a name..."
        returnKeyType="search"
        autoCorrect={false}
      />

      {trimmedQuery.length > 0 ? (
        <Tappable
          label={`Use ${trimmedQuery} as custom place`}
          onPress={() => handleSelectManual(trimmedQuery)}
          style={st.customActionRow}
        >
          <Icon name="plus" size={16} color="primary" />
          <Text variant="smallStrong" color="primary" numberOfLines={1} style={{ flex: 1 }}>
            {`Use "${trimmedQuery}" as custom place`}
          </Text>
        </Tappable>
      ) : null}

      {activeNotice ? (
        <View style={[st.noticeBox, activeNotice.tone === "warning" ? st.noticeBoxWarning : null]}>
          <Text variant="small" color={activeNotice.tone === "warning" ? "warning" : "textMuted"}>
            {activeNotice.text}
          </Text>
        </View>
      ) : null}

      {isSearching ? (
        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            SEARCH RESULTS
          </Text>
          {trimmedQuery.length < 2 ? (
            <Text variant="caption" color="textMuted">
              Type at least 2 characters to search Google Places, or tap above to use it as a custom place.
            </Text>
          ) : searchLoading ? (
            <View style={st.loadingRow}>
              <ActivityIndicator size="small" color={colors.primaryText} />
              <Text variant="small" color="textMuted">
                Searching places...
              </Text>
            </View>
          ) : searchCandidates.length > 0 ? (
            <View style={st.candidateList}>{searchCandidates.map(renderCandidateRow)}</View>
          ) : !searchNotice ? (
            <Text variant="small" color="textMuted">
              {`No matching places found. You can still use "${trimmedQuery}" as a custom place.`}
            </Text>
          ) : null}
        </View>
      ) : (
        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            NEARBY PLACES
          </Text>
          {nearbyLoading ? (
            <View style={st.loadingRow}>
              <ActivityIndicator size="small" color={colors.primaryText} />
              <Text variant="small" color="textMuted">
                Finding nearby places...
              </Text>
            </View>
          ) : nearbyCandidates.length > 0 ? (
            <View style={st.candidateList}>{nearbyCandidates.map(renderCandidateRow)}</View>
          ) : !nearbyNotice ? (
            <Text variant="small" color="textMuted">
              {biasCoords
                ? "No nearby places found. Search above or pick a quick label."
                : "Search for a place above, or choose a quick label."}
            </Text>
          ) : null}
        </View>
      )}
    </ScrollView>
  );
}
