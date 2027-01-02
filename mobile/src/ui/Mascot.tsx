/**
 * The website's ghost (static/mascot.js), drawn with react-native-svg: same silhouette, same four poses, same colors and sizes.
 * Keep the two in step. The eyes and mouth are cut-outs, painted in whatever surface is behind the ghost, so pass `surface`.
 */
import { useId } from 'react';
import { View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, Ellipse, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { Text } from './components';
import { useTheme } from './theme';

export type MascotPose = 'eat' | 'lift' | 'sprint' | 'podium';

const BODY =
  'M85 14 C112 14 131 36 131 68 C131 94 129 110 125 118 ' +
  'C121 126 113 118 107 123 C101 128 95 120 89 125 ' +
  'C83 130 77 121 71 125 C65 129 59 120 53 123 ' +
  'C47 126 41 126 37 118 C33 110 31 94 31 68 C31 36 58 14 85 14 Z';

const INK = { light: { body: '#6b6d78', detail: '#3f414a' }, dark: { body: '#f5f5f7', detail: '#8e8e93' } };

export function Mascot({ pose, surface, width = 116 }: { pose: MascotPose; surface: string; width?: number }) {
  const { scheme, colors } = useTheme();
  const { body, detail } = INK[scheme];
  const band = `rcMascotBand${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <View testID={`mascot-${pose}`} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={(width * 150) / 190} viewBox="0 0 190 150">
        {pose === 'eat' ? (
          <>
            <Path d={BODY} fill={body} />
            <Circle cx={68} cy={62} r={6.5} fill={surface} />
            <Circle cx={102} cy={62} r={6.5} fill={surface} />
            <Ellipse cx={85} cy={90} rx={11} ry={13.5} fill={surface} />
            <Circle cx={146} cy={78} r={3.2} fill={body} />
            <Circle cx={156} cy={93} r={2.2} fill={detail} />
            <Circle cx={141} cy={99} r={2.6} fill={detail} />
          </>
        ) : null}
        {pose === 'lift' ? (
          <>
            <Defs>
              <ClipPath id={band}>
                <Path d={BODY} />
              </ClipPath>
            </Defs>
            <Path d={BODY} fill={body} />
            <Rect x={24} y={38} width={140} height={11} fill={detail} clipPath={`url(#${band})`} />
            <Circle cx={68} cy={66} r={6.5} fill={surface} />
            <Circle cx={102} cy={66} r={6.5} fill={surface} />
            <Path d="M74 96 C79 88 91 88 96 96" stroke={surface} strokeWidth={4.5} strokeLinecap="round" fill="none" />
            <Path d="M141 60 C141 60 147 70 147 74 A 6 6 0 0 1 135 74 C135 70 141 60 141 60 Z" fill={detail} />
            <Line x1={140} y1={126} x2={170} y2={126} stroke={body} strokeWidth={4} strokeLinecap="round" />
            <Rect x={136} y={116} width={8} height={20} rx={3} fill={body} />
            <Rect x={166} y={116} width={8} height={20} rx={3} fill={body} />
          </>
        ) : null}
        {pose === 'sprint' ? (
          <>
            <G stroke={detail} strokeWidth={4.5} strokeLinecap="round">
              <Line x1={8} y1={52} x2={40} y2={52} />
              <Line x1={4} y1={76} x2={32} y2={76} />
              <Line x1={12} y1={100} x2={38} y2={100} />
            </G>
            <G transform="translate(30 4) rotate(13 85 70)">
              <Path d={BODY} fill={body} />
              <Circle cx={70} cy={64} r={6} fill={surface} />
              <Circle cx={103} cy={64} r={6} fill={surface} />
              <G stroke={surface} strokeWidth={4.5} strokeLinecap="round">
                <Line x1={61} y1={50} x2={79} y2={55} />
                <Line x1={112} y1={50} x2={94} y2={55} />
              </G>
              <Path d="M74 84 Q86 100 98 84 Z" fill={surface} />
            </G>
          </>
        ) : null}
        {pose === 'podium' ? (
          <>
            <Rect x={48} y={100} width={94} height={36} rx={5} fill={colors.bg} stroke={detail} strokeWidth={2.5} />
            <SvgText x={95} y={126} textAnchor="middle" fill={detail} fontSize={19} fontWeight="700">
              1
            </SvgText>
            <G transform="translate(42 22) scale(0.62)">
              <Path d={BODY} fill={body} />
              <Circle cx={68} cy={60} r={7} fill={surface} />
              <Circle cx={102} cy={60} r={7} fill={surface} />
              <Path d="M72 86 C79 100 91 100 98 86 Z" fill={surface} />
            </G>
          </>
        ) : null}
      </Svg>
    </View>
  );
}

/**
 * The website's `.rc-empty`: the ghost, a headline and a quieter line. `query` replaces `{query}` in the title in a heavier weight,
 * so pass the title with the placeholder still in it. `inSheet` is the website's tighter version for the logging sheets.
 */
export function MascotEmpty({ pose, title, sub, query, surface, inSheet }: { pose: MascotPose; title: string; sub?: string; query?: string; surface: string; inSheet?: boolean }) {
  const parts = title.split('{query}');
  return (
    <View accessibilityLiveRegion="polite" style={{ alignItems: 'center', paddingTop: inSheet ? 18 : 26, paddingBottom: inSheet ? 10 : 18 }}>
      <View style={{ marginBottom: inSheet ? 12 : 14 }}>
        <Mascot pose={pose} surface={surface} width={inSheet ? 104 : 116} />
      </View>
      <Text style={{ fontSize: 15, fontWeight: '700', textAlign: 'center' }}>
        {parts.length === 1
          ? title
          : parts.map((part, i) => (
              <Text key={i} style={{ fontSize: 15, fontWeight: '700' }}>
                {i > 0 ? <Text style={{ fontSize: 15, fontWeight: '800' }}>{query}</Text> : null}
                {part}
              </Text>
            ))}
      </Text>
      {sub ? (
        <Text secondary style={{ fontSize: 13, marginTop: 5, textAlign: 'center' }}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}
