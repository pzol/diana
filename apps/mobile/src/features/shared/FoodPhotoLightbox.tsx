import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { FoodPhoto } from "@diana/contracts";
import { estimateBase64ByteSize, formatPhotoStorageSize, toJpegDataUri } from "@/features/entry/aiPhotoPrepCore";
import { Button, IconButton, Text, layout, radius, space, themedStyles } from "@/ui";
import {
  clampGalleryIndex,
  computeLightboxFrameHeight,
  galleryIndexFromOffset,
  resolveLightboxPhotos,
} from "./foodPhotoGalleryHelpers";

export type FoodPhotoLightboxProps = {
  photo?: FoodPhoto | null;
  photos?: readonly FoodPhoto[] | null;
  initialIndex?: number;
  title?: string;
  inline?: boolean;
  onClose: () => void;
  onRemove?: (photo: FoodPhoto) => void;
};

const useSt = themedStyles((c) => ({
  backdrop: {
    flex: 1,
    backgroundColor: c.overlay,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: space.lg,
  },
  inlineBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 100,
    backgroundColor: c.overlay,
    justifyContent: "center",
    alignItems: "center",
    padding: space.lg,
  },
  dismissOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  card: {
    width: "100%",
    ...(Platform.OS === "web" ? { maxWidth: layout.maxContent } : {}),
    backgroundColor: c.surfaceElevated,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: c.border,
    padding: space.lg,
    gap: space.md,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  imageFrame: {
    width: "100%",
    borderRadius: radius.lg,
    overflow: "hidden",
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    alignItems: "center",
    justifyContent: "center",
  },
  image: {
    width: "100%",
    height: "100%",
  },
  carousel: {
    width: "100%",
    height: "100%",
  },
  carouselContent: {
    alignItems: "center",
  },
  slide: {
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  galleryNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  dotsRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 4,
  },
  dotHitArea: {
    minWidth: 20,
    minHeight: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.borderStrong,
  },
  dotActive: {
    width: 16,
    backgroundColor: c.primary,
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.sm,
  },
}));

export function FoodPhotoLightbox({
  photo,
  photos,
  initialIndex = 0,
  title,
  inline = false,
  onClose,
  onRemove,
}: FoodPhotoLightboxProps) {
  const st = useSt();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const resolvedPhotos = useMemo(() => resolveLightboxPhotos(photo, photos), [photo, photos]);
  const [activeIndex, setActiveIndex] = useState(() => clampGalleryIndex(initialIndex, resolvedPhotos.length));
  const [frameWidth, setFrameWidth] = useState(0);
  const [pageWidth, setPageWidth] = useState(0);
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  const safeIndex = clampGalleryIndex(activeIndex, resolvedPhotos.length);
  const activeIndexRef = useRef(safeIndex);

  useEffect(() => {
    activeIndexRef.current = safeIndex;
  }, [safeIndex]);

  useEffect(() => {
    if (pageWidth > 0 && resolvedPhotos.length > 1) {
      const targetIndex = clampGalleryIndex(activeIndexRef.current, resolvedPhotos.length);
      scrollViewRef.current?.scrollTo({ x: targetIndex * pageWidth, y: 0, animated: false });
    }
  }, [pageWidth, resolvedPhotos.length]);

  const scrollToIndex = useCallback(
    (nextIndex: number) => {
      const clamped = clampGalleryIndex(nextIndex, resolvedPhotos.length);
      activeIndexRef.current = clamped;
      setActiveIndex(clamped);
      if (pageWidth > 0) {
        scrollViewRef.current?.scrollTo({
          x: clamped * pageWidth,
          y: 0,
          animated: Platform.OS !== "web",
        });
      }
    },
    [pageWidth, resolvedPhotos.length],
  );

  const syncIndexFromScrollEvent = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const nextIndex = galleryIndexFromOffset(event.nativeEvent.contentOffset.x, pageWidth, resolvedPhotos.length);
      setActiveIndex((current) => (current === nextIndex ? current : nextIndex));
    },
    [pageWidth, resolvedPhotos.length],
  );

  const handleFrameLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setFrameWidth((current) => (current === nextWidth ? current : nextWidth));
    }
  }, []);

  const handleCarouselLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setPageWidth((current) => (current === nextWidth ? current : nextWidth));
    }
  }, []);

  if (resolvedPhotos.length === 0) return null;

  const isGallery = resolvedPhotos.length > 1;
  const activePhoto = resolvedPhotos[safeIndex]!;
  const sizeLabel = formatPhotoStorageSize(estimateBase64ByteSize(activePhoto.imageBase64));
  const baseMetadataLabel =
    activePhoto.width > 0 && activePhoto.height > 0
      ? `${activePhoto.width}×${activePhoto.height} · ${sizeLabel}`
      : sizeLabel;
  const metadataLabel = isGallery
    ? `${safeIndex + 1} / ${resolvedPhotos.length} · ${baseMetadataLabel}`
    : baseMetadataLabel;

  const horizontalPadding = inline ? space.lg * 2 : Math.max(insets.left, space.lg) + Math.max(insets.right, space.lg);
  const verticalPadding = inline ? space.lg * 2 : Math.max(insets.top, space.lg) + Math.max(insets.bottom, space.lg);
  const estimatedCardWidth =
    Platform.OS === "web"
      ? Math.min(windowWidth - horizontalPadding, layout.maxContent)
      : windowWidth - horizontalPadding;
  const estimatedFrameWidth = Math.max(120, Math.round(estimatedCardWidth - space.lg * 2));
  const effectiveFrameWidth = frameWidth > 0 ? frameWidth : estimatedFrameWidth;
  const slideWidth = pageWidth > 0 ? pageWidth : Math.max(1, effectiveFrameWidth - 2);
  const frameHeight = computeLightboxFrameHeight({
    photos: resolvedPhotos,
    frameWidth: effectiveFrameWidth,
    viewportHeight: Math.max(240, windowHeight - verticalPadding),
    reservedChromeHeight: isGallery ? 196 : 148,
  });

  const content = (
    <View
      style={
        inline
          ? st.inlineBackdrop
          : [
              st.backdrop,
              {
                paddingTop: Math.max(insets.top, space.lg),
                paddingBottom: Math.max(insets.bottom, space.lg),
                paddingLeft: Math.max(insets.left, space.lg),
                paddingRight: Math.max(insets.right, space.lg),
              },
            ]
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close meal photo preview"
        style={st.dismissOverlay}
        onPress={onClose}
      />
      <View style={st.card}>
        <View style={st.header}>
          <View style={st.headerText}>
            <Text variant="h3" numberOfLines={1}>
              {title?.trim() || "Meal Photo"}
            </Text>
            <Text variant="caption" color="textMuted" tabular>
              {metadataLabel}
            </Text>
          </View>
          <IconButton icon="close" label="Close photo" onPress={onClose} />
        </View>

        <View style={[st.imageFrame, { height: frameHeight }]} onLayout={handleFrameLayout}>
          {isGallery ? (
            <ScrollView
              ref={scrollViewRef}
              horizontal
              pagingEnabled
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              scrollEventThrottle={16}
              style={st.carousel}
              contentContainerStyle={st.carouselContent}
              onLayout={handleCarouselLayout}
              onMomentumScrollEnd={syncIndexFromScrollEvent}
              onScrollEndDrag={syncIndexFromScrollEvent}
              onScroll={Platform.OS === "web" ? syncIndexFromScrollEvent : undefined}
            >
              {resolvedPhotos.map((item, idx) => (
                <View key={`${item.id}-${idx}`} style={[st.slide, { width: slideWidth }]}>
                  <Image
                    source={{ uri: toJpegDataUri(item.imageBase64) }}
                    style={st.image}
                    resizeMode="contain"
                    accessibilityLabel={
                      title
                        ? `${title} meal photo ${idx + 1} of ${resolvedPhotos.length}`
                        : `Saved meal photo ${idx + 1} of ${resolvedPhotos.length}`
                    }
                  />
                </View>
              ))}
            </ScrollView>
          ) : (
            <Image
              source={{ uri: toJpegDataUri(activePhoto.imageBase64) }}
              style={st.image}
              resizeMode="contain"
              accessibilityLabel={title ? `${title} meal photo` : "Saved meal photo"}
            />
          )}
        </View>

        {isGallery ? (
          <View style={st.galleryNav}>
            <Button
              title="Prev"
              icon="chevronLeft"
              variant="outline"
              size="sm"
              disabled={safeIndex === 0}
              accessibilityLabel="Previous photo"
              onPress={() => scrollToIndex(safeIndex - 1)}
            />
            <View style={st.dotsRow}>
              {resolvedPhotos.map((item, idx) => (
                <Pressable
                  key={`${item.id}-${idx}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Photo ${idx + 1} of ${resolvedPhotos.length}`}
                  accessibilityState={{ selected: idx === safeIndex }}
                  onPress={() => scrollToIndex(idx)}
                  style={st.dotHitArea}
                >
                  <View style={[st.dot, idx === safeIndex ? st.dotActive : null]} />
                </Pressable>
              ))}
            </View>
            <Button
              title="Next"
              icon="chevronRight"
              variant="outline"
              size="sm"
              disabled={safeIndex === resolvedPhotos.length - 1}
              accessibilityLabel="Next photo"
              onPress={() => scrollToIndex(safeIndex + 1)}
            />
          </View>
        ) : null}

        <View style={st.footer}>
          {onRemove ? (
            <Button
              title="Remove photo"
              icon="trash"
              variant="outline"
              size="sm"
              onPress={() => onRemove(activePhoto)}
            />
          ) : null}
          <Button title="Close" variant="secondary" size="sm" onPress={onClose} />
        </View>
      </View>
    </View>
  );

  if (inline) {
    return content;
  }

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      {content}
    </Modal>
  );
}
