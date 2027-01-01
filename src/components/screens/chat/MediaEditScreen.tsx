import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  PanResponder,
  type PanResponderInstance,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { Check, FlipHorizontal2, RotateCcw, Undo2, X, type LucideIcon } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { spacing, typography, useStyles, type ThemeColors } from '@components/design-system';
import type { RootScreenProps } from '@navigation/types';
import type { PickedMedia } from '@media/mediaUploadService';
import { saveEditedCopy } from '@services/mediaVisibilityService';
import { handBackToCompose, openComposeWithEdit } from './editHandBack';
import {
  containRect,
  flipCropHorizontal,
  FULL_CROP,
  isFullCrop,
  moveCrop,
  moveCropCorner,
  rotateCropLeft,
  toPixelCrop,
  type CropCorner,
  type CropRect,
} from '../../../utils/cropMath';

const HANDLE = 28;

interface Working {
  uri: string;
  width: number;
  height: number;
}

/**
 * Basic photo editing, WhatsApp-style: crop (drag a corner, or drag inside to
 * move the crop), rotate left, flip. Rotate and flip apply at once to a new
 * file; the crop applies on Done, which saves the edited copy to the phone's
 * gallery and opens the send preview for this chat with it (or hands
 * it back to the preview it came from), to caption and send if the user
 * wants. The original message and file are never changed.
 */
export function MediaEditScreen({ navigation, route }: RootScreenProps<'MediaEdit'>) {
  const { sourceUri, chatRoomJid, isGroup, chatTitle, composeIndex } = route.params;
  const styles = useStyles(makeStyles);
  const [working, setWorking] = useState<Working | null>(null);
  const [crop, setCrop] = useState<CropRect>(FULL_CROP);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [busy, setBusy] = useState(false);
  const edited = useRef(false);

  // Read the photo's size once (a no-op render).
  useEffect(() => {
    let cancelled = false;
    void ImageManipulator.manipulate(sourceUri)
      .renderAsync()
      .then((image) => {
        if (!cancelled) setWorking({ uri: sourceUri, width: image.width, height: image.height });
      })
      .catch(() => {
        if (!cancelled) {
          Alert.alert("Couldn't open this photo");
          navigation.goBack();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sourceUri, navigation]);

  const shown = working
    ? containRect(working.width, working.height, box.width, box.height)
    : { left: 0, top: 0, width: 0, height: 0 };

  const apply = async (transform: 'rotate' | 'flip') => {
    if (!working || busy) return;
    setBusy(true);
    try {
      const context = ImageManipulator.manipulate(working.uri);
      if (transform === 'rotate') context.rotate(-90);
      else context.flip('horizontal');
      const image = await context.renderAsync();
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 1 });
      setWorking({ uri: saved.uri, width: saved.width, height: saved.height });
      // Keep the crop on the same part of the picture.
      setCrop((prev) => (transform === 'rotate' ? rotateCropLeft(prev) : flipCropHorizontal(prev)));
      edited.current = true;
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    if (!working) return;
    edited.current = false;
    setCrop(FULL_CROP);
    void ImageManipulator.manipulate(sourceUri)
      .renderAsync()
      .then((image) => setWorking({ uri: sourceUri, width: image.width, height: image.height }));
  };

  /** Applies the crop and returns the edited copy, or null after showing an error. */
  const render = async (): Promise<PickedMedia | null> => {
    if (!working) return null;
    let result: Working;
    try {
      if (isFullCrop(crop)) {
        result = working;
      } else {
        const image = await ImageManipulator.manipulate(working.uri)
          .crop(toPixelCrop(crop, working.width, working.height))
          .renderAsync();
        const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 1 });
        result = { uri: saved.uri, width: saved.width, height: saved.height };
      }
    } catch (error) {
      if (__DEV__) console.log('[MediaEditScreen] crop failed:', error);
      Alert.alert("Couldn't save the edit", 'Try again.');
      return null;
    }
    return {
      uri: result.uri,
      width: result.width,
      height: result.height,
      type: 'image',
      mimeType: 'image/jpeg',
      fileSize: fileSize(result.uri) ?? undefined,
      fileName: null,
      assetId: null,
    };
  };

  // Done keeps the edit: a copy goes to the phone's gallery, then the send
  // preview for this chat opens with it (the one it came from, or a new one),
  // where the user adds a caption and decides whether to send it.
  const done = async () => {
    if (!working || busy) return;
    if (!edited.current) {
      navigation.goBack();
      return;
    }
    setBusy(true);
    const asset = await render();
    const savedToGallery = asset ? await saveEditedCopy(asset.uri, 'image') : false;
    setBusy(false);
    if (!asset) return;
    if (composeIndex != null) {
      handBackToCompose(navigation, composeIndex, asset, savedToGallery);
      return;
    }
    openComposeWithEdit(navigation, { chatRoomJid, isGroup, chatTitle }, asset, savedToGallery);
  };

  return (
    <SafeAreaView testID="media-edit" style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <EditButton
          testID="media-edit.cancel"
          label="Cancel"
          icon={X}
          onPress={navigation.goBack}
        />
        <Text style={[typography.labelLg, styles.title]}>Edit photo</Text>
        <EditButton
          testID="media-edit.done"
          label="Done"
          icon={Check}
          onPress={() => void done()}
          disabled={!working || busy}
        />
      </View>

      <View
        style={styles.canvas}
        onLayout={(e: LayoutChangeEvent) => setBox(e.nativeEvent.layout)}
        testID="media-edit.canvas"
      >
        {working ? (
          <>
            <Image
              source={{ uri: working.uri }}
              style={{
                position: 'absolute',
                left: shown.left,
                top: shown.top,
                width: shown.width,
                height: shown.height,
              }}
              contentFit="fill"
            />
            {shown.width > 0 ? (
              <CropOverlay
                shown={shown}
                crop={crop}
                onChange={(next) => {
                  edited.current = true;
                  setCrop(next);
                }}
              />
            ) : null}
          </>
        ) : null}
        {!working || busy ? (
          <ActivityIndicator style={StyleSheet.absoluteFill} size="large" color="#FFFFFF" />
        ) : null}
      </View>

      <View style={styles.toolbar}>
        <EditButton
          testID="media-edit.rotate"
          label="Rotate left"
          icon={RotateCcw}
          onPress={() => void apply('rotate')}
          disabled={!working || busy}
        />
        <EditButton
          testID="media-edit.flip"
          label="Flip"
          icon={FlipHorizontal2}
          onPress={() => void apply('flip')}
          disabled={!working || busy}
        />
        <EditButton
          testID="media-edit.reset"
          label="Reset"
          icon={Undo2}
          onPress={reset}
          disabled={!working || busy}
        />
      </View>
    </SafeAreaView>
  );
}

function fileSize(uri: string): number | null {
  try {
    return new File(uri).size ?? null;
  } catch {
    return null;
  }
}

/** The crop frame: dim outside, four draggable corners, drag inside to move. */
function CropOverlay({
  shown,
  crop,
  onChange,
}: {
  shown: { left: number; top: number; width: number; height: number };
  crop: CropRect;
  onChange: (next: CropRect) => void;
}) {
  const styles = useStyles(makeStyles);
  // Responders are made once, after mount; their handlers read the latest
  // values through refs, never during render.
  const latest = useRef({ crop, shown, onChange });
  useLayoutEffect(() => {
    latest.current = { crop, shown, onChange };
  });
  const [responders, setResponders] = useState<Record<
    CropCorner | 'move',
    PanResponderInstance
  > | null>(null);
  useEffect(() => {
    let start = latest.current.crop;
    const make = (target: CropCorner | 'move') =>
      PanResponder.create({
        // A drag stays with the view it started on: the frame (which holds
        // the corners) must not take a corner's drag once it moves.
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => false,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          start = latest.current.crop;
        },
        onPanResponderMove: (_, gesture) => {
          const { shown: area, onChange: change } = latest.current;
          const dx = gesture.dx / Math.max(1, area.width);
          const dy = gesture.dy / Math.max(1, area.height);
          change(
            target === 'move' ? moveCrop(start, dx, dy) : moveCropCorner(start, target, dx, dy),
          );
        },
      });
    setResponders({
      move: make('move'),
      topLeft: make('topLeft'),
      topRight: make('topRight'),
      bottomLeft: make('bottomLeft'),
      bottomRight: make('bottomRight'),
    });
  }, []);

  const left = shown.left + crop.x * shown.width;
  const top = shown.top + crop.y * shown.height;
  const width = crop.width * shown.width;
  const height = crop.height * shown.height;
  // Inside the frame: Android delivers no touches outside a view's bounds.
  const corners: { key: CropCorner; style: object }[] = [
    { key: 'topLeft', style: { left: 0, top: 0 } },
    { key: 'topRight', style: { right: 0, top: 0 } },
    { key: 'bottomLeft', style: { left: 0, bottom: 0 } },
    { key: 'bottomRight', style: { right: 0, bottom: 0 } },
  ];

  return (
    <>
      {/* Dim the parts that will be cut off. */}
      <View
        pointerEvents="none"
        style={[
          styles.dim,
          { left: shown.left, top: shown.top, width: shown.width, height: top - shown.top },
        ]}
      />
      <View
        pointerEvents="none"
        style={[
          styles.dim,
          {
            left: shown.left,
            top: top + height,
            width: shown.width,
            height: shown.top + shown.height - top - height,
          },
        ]}
      />
      <View
        pointerEvents="none"
        style={[styles.dim, { left: shown.left, top, width: left - shown.left, height }]}
      />
      <View
        pointerEvents="none"
        style={[
          styles.dim,
          { left: left + width, top, width: shown.left + shown.width - left - width, height },
        ]}
      />
      <View
        testID="media-edit.crop"
        style={[styles.frame, { left, top, width, height }]}
        {...responders?.move.panHandlers}
      >
        {corners.map(({ key, style }) => (
          <View
            key={key}
            testID={`media-edit.crop.${key}`}
            style={[styles.handle, style]}
            {...responders?.[key].panHandlers}
          />
        ))}
      </View>
    </>
  );
}

function EditButton({
  testID,
  label,
  icon: Icon,
  onPress,
  disabled,
}: {
  testID: string;
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  disabled?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      style={[styles.button, disabled && styles.buttonDisabled]}
    >
      <Icon size={22} color="#FFFFFF" />
      <Text style={[typography.labelSm, styles.buttonLabel]}>{label}</Text>
    </Pressable>
  );
}

const makeStyles = (_colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: '#000000' },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    title: { color: '#FFFFFF' },
    canvas: { flex: 1, margin: spacing.lg },
    dim: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.55)' },
    frame: { position: 'absolute', borderWidth: 2, borderColor: '#FFFFFF' },
    handle: {
      position: 'absolute',
      width: HANDLE,
      height: HANDLE,
      borderRadius: HANDLE / 2,
      backgroundColor: '#FFFFFF',
      opacity: 0.9,
    },
    toolbar: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      paddingVertical: spacing.md,
    },
    button: { alignItems: 'center', minWidth: 64, padding: spacing.xs },
    buttonDisabled: { opacity: 0.4 },
    buttonLabel: { color: '#FFFFFF', marginTop: spacing.xs },
  });
