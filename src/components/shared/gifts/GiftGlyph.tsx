import Svg, { Path, Rect } from 'react-native-svg';

export type GiftGlyphName = 'sparkle' | 'cards' | 'diamond' | 'coin' | 'star';

/**
 * The Game tab's gift line icons, drawn on a 24×24 grid exactly as in the
 * "Game tab" mockups (design canvas, GameTab.dc.html): the AI credits tab's
 * sparkle, the Digital gifts tab's stacked cards, and the outline diamond and
 * coin on the pack cards, and the gift details page's Reach level star. Lucide has near matches but not these shapes.
 */
export function GiftGlyph({
  name,
  size,
  color,
  strokeWidth = 2,
}: {
  name: GiftGlyphName;
  size: number;
  color: string;
  strokeWidth?: number;
}) {
  const stroke = { stroke: color, strokeWidth, fill: 'none' } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'sparkle' ? (
        <>
          <Path {...stroke} d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
          <Path {...stroke} d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
        </>
      ) : name === 'cards' ? (
        <>
          <Rect {...stroke} x={5} y={3} width={12} height={17} rx={2} />
          <Path {...stroke} d="M9 20.5l9.5-2.5L15 4.5" />
        </>
      ) : name === 'star' ? (
        <Path
          {...stroke}
          d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"
        />
      ) : name === 'diamond' ? (
        <Path {...stroke} d="M6 3h12l4 6-10 12L2 9zM2 9h20" />
      ) : (
        <Path {...stroke} d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v10" />
      )}
    </Svg>
  );
}
