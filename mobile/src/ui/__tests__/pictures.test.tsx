import { render } from '@testing-library/react-native';
import { EXERCISE_ICONS } from '@/data/exerciseIcons';
import { CUSTOM_FOOD_ICON_IMAGES, FOOD_IMAGES } from '@/data/foodImages';
import { FOOD_LIBRARY } from '@/logic/foods';
import { exerciseByName } from '@/logic/workouts';

import { ExerciseIcon, FoodIcon } from '../pictures';

/** Whether a picture (an RN Image) is drawn anywhere in what was rendered. */
const picturesIn = (view: { toJSON: () => unknown }) => (JSON.stringify(view.toJSON()).match(/"type":"Image"/g) ?? []).length;

describe('the website’s pictures', () => {
  it('every exercise picture belongs to an exercise in the library, and there are as many as the website has', () => {
    const names = Object.keys(EXERCISE_ICONS);
    expect(names).toHaveLength(227);
    expect(names.filter((n) => !exerciseByName(n))).toEqual([]);
  });

  it('every food picture belongs to a food in the library, and there are as many as the website has', () => {
    const known = new Set(FOOD_LIBRARY.map((f) => f.name));
    const names = Object.keys(FOOD_IMAGES);
    expect(names).toHaveLength(466);
    expect(names.filter((n) => !known.has(n))).toEqual([]);
  });

  it('the custom-food pictures are the website’s sixteen', () => {
    expect(Object.keys(CUSTOM_FOOD_ICON_IMAGES)).toHaveLength(16);
  });
});

describe('ExerciseIcon', () => {
  it('shows the website’s picture for an exercise that has one', async () => {
    const view = await render(<ExerciseIcon name="Flat Bench Press" />);
    expect(picturesIn(view)).toBe(1);
  });

  it('falls back to the exercise’s emoji when there is no picture', async () => {
    const name = 'Machine Chest Press';
    expect(EXERCISE_ICONS[name]).toBeUndefined();
    const view = await render(<ExerciseIcon name={name} />);
    expect(picturesIn(view)).toBe(0);
    expect(view.getByText(exerciseByName(name)?.emoji ?? '💪', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('shows a custom exercise’s own emoji, never a library picture', async () => {
    const view = await render(<ExerciseIcon name="Flat Bench Press" emoji="🔥" />);
    expect(picturesIn(view)).toBe(0);
    expect(view.getByText('🔥', { includeHiddenElements: true })).toBeOnTheScreen();
  });
});

describe('FoodIcon', () => {
  it('shows the website’s picture for a food that has one', async () => {
    const name = Object.keys(FOOD_IMAGES)[0];
    const view = await render(<FoodIcon name={name} />);
    expect(picturesIn(view)).toBe(1);
  });

  it('falls back to the food’s emoji when there is no picture', async () => {
    const view = await render(<FoodIcon name="Something nobody has a picture of" />);
    expect(picturesIn(view)).toBe(0);
    expect(view.getByText('🍽️', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('a custom food’s own emoji shows as the emoji, and a website picture slug shows as the picture', async () => {
    const emoji = await render(<FoodIcon name="My shake" emoji="🥤" />);
    expect(emoji.getByText('🥤', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(picturesIn(emoji)).toBe(0);
    const slug = await render(<FoodIcon name="My rice" emoji="white_rice_cooked" />);
    expect(picturesIn(slug)).toBe(1);
    expect(slug.queryByText('white_rice_cooked', { includeHiddenElements: true })).toBeNull();
  });
});
