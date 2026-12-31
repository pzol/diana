import type { ComponentRef, ReactNode, Ref } from "react";
import { Pressable, TextInput, View, type KeyboardTypeOptions, type StyleProp, type ViewStyle } from "react-native";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";
import { themedStyles, useColors } from "./theme";
import { layout, radius, space, typography } from "./tokens";

const useSt = themedStyles((c) => ({
  wrapper: {
    gap: space.xs,
    minWidth: 0,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: layout.touch,
    minWidth: 0,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  rowListening: {
    borderColor: c.danger,
  },
  input: {
    flex: 1,
    minWidth: 0,
    ...typography.body,
    color: c.text,
    paddingVertical: space.sm,
  },
  clearBtn: {
    minWidth: 32,
    minHeight: 32,
    alignItems: "center",
    justifyContent: "center",
  },
}));

export function TextField({
  label,
  accessibilityLabel,
  value,
  onChangeText,
  placeholder,
  leadingIcon,
  keyboardType,
  autoCapitalize,
  autoCorrect,
  autoFocus,
  returnKeyType,
  submitBehavior,
  onSubmitEditing,
  onFocus,
  onBlur,
  clearable,
  suffix,
  trailingAccessory,
  listening,
  inputRef,
  style,
}: {
  label?: string;
  accessibilityLabel?: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  leadingIcon?: IconName;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  autoCorrect?: boolean;
  autoFocus?: boolean;
  returnKeyType?: "done" | "search" | "next" | "go";
  submitBehavior?: "submit" | "blurAndSubmit" | "newline";
  onSubmitEditing?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  clearable?: boolean;
  suffix?: string;
  trailingAccessory?: ReactNode;
  listening?: boolean;
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
  style?: StyleProp<ViewStyle>;
}) {
  const st = useSt();
  const c = useColors();

  return (
    <View style={[st.wrapper, style]}>
      {label ? (
        <Text variant="smallStrong" color="textMuted">
          {label}
        </Text>
      ) : null}
      <View style={[st.row, listening && st.rowListening]}>
        {leadingIcon ? <Icon name={leadingIcon} size={18} color="textMuted" /> : null}
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={c.textSubtle}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          autoFocus={autoFocus}
          returnKeyType={returnKeyType}
          submitBehavior={submitBehavior}
          onSubmitEditing={onSubmitEditing}
          onFocus={onFocus}
          onBlur={onBlur}
          style={st.input}
          accessibilityLabel={accessibilityLabel ?? label ?? placeholder}
        />
        {suffix ? (
          <Text variant="smallStrong" color="textMuted">
            {suffix}
          </Text>
        ) : null}
        {clearable && value.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear text"
            onPress={() => onChangeText("")}
            style={st.clearBtn}
          >
            <Icon name="close" size={16} color="textMuted" />
          </Pressable>
        ) : null}
        {trailingAccessory}
      </View>
    </View>
  );
}
