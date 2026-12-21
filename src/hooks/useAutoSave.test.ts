// useAutoSave: the Settings name/status fields save after a pause in typing,
// and immediately when the app backgrounds or the screen goes away.
import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { AUTO_SAVE_DELAY_MS, useAutoSave } from './useAutoSave';

let appStateListener: ((state: AppStateStatus) => void) | null = null;

beforeEach(() => {
  jest.useFakeTimers();
  appStateListener = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as (state: AppStateStatus) => void;
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

type Props = { value: string; savedValue: string };

function setup(save: jest.Mock, initial: Props, isValid?: (v: string) => boolean) {
  return renderHook((props: Props) => useAutoSave({ ...props, save, isValid }), { initialProps: initial });
}

it('saves once typing has paused, not on every keystroke', async () => {
  const save = jest.fn().mockResolvedValue(undefined);
  const { result, rerender } = await setup(save, { value: 'A', savedValue: 'A' });

  await rerender({ value: 'Al', savedValue: 'A' });
  await act(async () => {
    jest.advanceTimersByTime(AUTO_SAVE_DELAY_MS - 100);
  });
  await rerender({ value: 'Ali', savedValue: 'A' });
  expect(result.current.state).toBe('pending');
  await act(async () => {
    jest.advanceTimersByTime(AUTO_SAVE_DELAY_MS - 100);
  });
  expect(save).not.toHaveBeenCalled();

  await act(async () => {
    jest.advanceTimersByTime(100);
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('Ali');
  expect(result.current.state).toBe('saved');
});

it('never saves a value that came from hydration', async () => {
  const save = jest.fn().mockResolvedValue(undefined);
  const { rerender } = await setup(save, { value: '', savedValue: '' });
  await rerender({ value: 'Keep collecting...', savedValue: 'Keep collecting...' });
  await act(async () => {
    jest.advanceTimersByTime(AUTO_SAVE_DELAY_MS * 2);
  });
  expect(save).not.toHaveBeenCalled();
});

it('never saves an invalid value', async () => {
  const save = jest.fn().mockResolvedValue(undefined);
  const { rerender } = await setup(save, { value: 'Ali', savedValue: 'Ali' }, (v) => v.length > 0);
  await rerender({ value: '', savedValue: 'Ali' });
  await act(async () => {
    jest.advanceTimersByTime(AUTO_SAVE_DELAY_MS * 2);
  });
  expect(save).not.toHaveBeenCalled();
});

it('saves immediately when the app goes to the background', async () => {
  const save = jest.fn().mockResolvedValue(undefined);
  const { rerender } = await setup(save, { value: 'a', savedValue: 'a' });
  await rerender({ value: 'ab', savedValue: 'a' });
  await act(async () => {
    appStateListener?.('background');
  });
  expect(save).toHaveBeenCalledWith('ab');
});

it('saves immediately when the screen unmounts', async () => {
  const save = jest.fn().mockResolvedValue(undefined);
  const { rerender, unmount } = await setup(save, { value: 'a', savedValue: 'a' });
  await rerender({ value: 'ab', savedValue: 'a' });
  await unmount();
  expect(save).toHaveBeenCalledWith('ab');
});

it('saves a change typed during an in-flight save right after it, in order', async () => {
  let finishFirst: () => void = () => undefined;
  const save = jest
    .fn()
    .mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)))
    .mockResolvedValue(undefined);
  const { result, rerender } = await setup(save, { value: 'a', savedValue: 'a' });

  await rerender({ value: 'ab', savedValue: 'a' });
  await act(async () => {
    jest.advanceTimersByTime(AUTO_SAVE_DELAY_MS);
  });
  expect(result.current.state).toBe('saving');
  await rerender({ value: 'abc', savedValue: 'a' });
  await act(async () => {
    finishFirst();
  });
  expect(save.mock.calls).toEqual([['ab'], ['abc']]);
  expect(result.current.state).toBe('saved');
});

it('reports a failure and retries on flush', async () => {
  const save = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const { result, rerender } = await setup(save, { value: 'a', savedValue: 'a' });
  await rerender({ value: 'ab', savedValue: 'a' });
  await act(async () => {
    jest.advanceTimersByTime(AUTO_SAVE_DELAY_MS);
  });
  expect(result.current.state).toBe('error');
  expect(result.current.error).toBe('offline');

  await act(async () => {
    await result.current.flush();
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(result.current.state).toBe('saved');
  expect(result.current.error).toBeNull();
});
