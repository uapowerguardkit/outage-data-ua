// Each layout has two to six interval columns, spaced 272 pixels apart.
export const layouts = [1862, 1870].flatMap(height => {
  const offset = height === 1870 ? 2 : 0;
  return Array.from({ length: 5 }, (_, i) => ({
    width: 780 + offset + 272 * i, height, offset, count: i + 2,
  }));
});

export const imageSizes = layouts.map(({ width, height }) => ({ width, height }));
