import { render, screen } from '@testing-library/react-native';

import { MascotEmpty } from '../Mascot';

it.each(['eat', 'lift', 'sprint', 'podium'] as const)('draws the %s ghost over what was searched for', async (pose) => {
  await render(<MascotEmpty pose={pose} surface="#ffffff" title="No match for {query}" query="zzz" sub="Try another name" />);

  // The drawing is hidden from screen readers; the words carry the message.
  expect(screen.getByTestId(`mascot-${pose}`, { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getByText(/No match for\s*zzz/)).toBeTruthy();
  expect(screen.getByText('Try another name')).toBeTruthy();
});
