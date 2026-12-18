/**
 * Inter, the website's face (self-hosted there as a variable woff2; a phone needs the static weights). React Native picks a custom font by
 * FAMILY NAME, not by fontWeight, so every weight the design uses is a family and `withFont` swaps a style's fontWeight for the right one.
 * Characters Inter does not have (Thai) fall back to the system face, which is what the website's Thai stack did too.
 */
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold } from '@expo-google-fonts/inter';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';

export const interFonts = { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold };

const FAMILY: Record<string, string> = {
  '100': 'Inter_400Regular',
  '200': 'Inter_400Regular',
  '300': 'Inter_400Regular',
  '400': 'Inter_400Regular',
  normal: 'Inter_400Regular',
  '500': 'Inter_500Medium',
  '600': 'Inter_600SemiBold',
  '700': 'Inter_700Bold',
  bold: 'Inter_700Bold',
  '800': 'Inter_800ExtraBold',
  '900': 'Inter_800ExtraBold',
};

export function interFamily(weight?: string | number): string {
  return FAMILY[String(weight ?? '400')] ?? 'Inter_400Regular';
}

/** The style with its fontWeight replaced by the matching Inter family (an explicit fontFamily is left alone). */
export function withFont(style: StyleProp<TextStyle>): TextStyle {
  const flat = StyleSheet.flatten(style) ?? {};
  if (flat.fontFamily) return flat;
  const { fontWeight, ...rest } = flat;
  return { ...rest, fontFamily: interFamily(fontWeight) };
}
