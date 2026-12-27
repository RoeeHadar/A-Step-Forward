/**
 * Stand-in for Google Fonts, read by next/font through
 * NEXT_FONT_GOOGLE_MOCKED_RESPONSES. Every request gets the same small answer,
 * so test builds do not depend on what Google returns to the runner.
 */
const css = ['hebrew', 'latin']
  .map(
    (subset) => `/* ${subset} */
@font-face {
  font-family: 'Test';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/test/${subset}.woff2) format('woff2');
  unicode-range: U+0000-00FF;
}`,
  )
  .join('\n');
module.exports = new Proxy({}, { get: () => css });
