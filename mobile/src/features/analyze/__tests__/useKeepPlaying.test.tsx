import { renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { useKeepPlaying } from '../useKeepPlaying';

it('starts the clip once its view is up and again when the app comes back, and stops listening when it goes away', async () => {
  const remove = jest.fn();
  const listen = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove });
  const player = { play: jest.fn() };
  const view = await renderHook(() => useKeepPlaying(player as never));
  expect(player.play).toHaveBeenCalledTimes(1);
  const changed = listen.mock.calls[0][1];
  changed('background');
  expect(player.play).toHaveBeenCalledTimes(1);
  changed('active');
  expect(player.play).toHaveBeenCalledTimes(2);
  await view.unmount();
  expect(remove).toHaveBeenCalled();
});
