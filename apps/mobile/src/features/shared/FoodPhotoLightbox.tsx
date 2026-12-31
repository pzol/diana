import { Image, Modal, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { FoodPhoto } from "@diana/contracts";
import { estimateBase64ByteSize, formatPhotoStorageSize, toJpegDataUri } from "@/features/entry/aiPhotoPrepCore";
import { Button, IconButton, Text, layout, radius, space, themedStyles } from "@/ui";

export type FoodPhotoLightboxProps = {
  photo: FoodPhoto | null;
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
    minHeight: 240,
    maxHeight: 420,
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
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.sm,
  },
}));

export function FoodPhotoLightbox({ photo, title, inline = false, onClose, onRemove }: FoodPhotoLightboxProps) {
  const st = useSt();
  const insets = useSafeAreaInsets();

  if (!photo) return null;

  const sizeLabel = formatPhotoStorageSize(estimateBase64ByteSize(photo.imageBase64));
  const metadataLabel =
    photo.width > 0 && photo.height > 0 ? `${photo.width}×${photo.height} · ${sizeLabel}` : sizeLabel;
  const aspectRatio = photo.width > 0 && photo.height > 0 ? photo.width / photo.height : 4 / 3;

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

        <View style={[st.imageFrame, { aspectRatio }]}>
          <Image
            source={{ uri: toJpegDataUri(photo.imageBase64) }}
            style={st.image}
            resizeMode="contain"
            accessibilityLabel={title ? `${title} meal photo` : "Saved meal photo"}
          />
        </View>

        <View style={st.footer}>
          {onRemove ? (
            <Button title="Remove photo" icon="trash" variant="outline" size="sm" onPress={() => onRemove(photo)} />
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
