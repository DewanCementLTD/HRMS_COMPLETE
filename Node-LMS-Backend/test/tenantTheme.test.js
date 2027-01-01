import test from 'node:test';
import assert from 'node:assert/strict';

// tenant.js reads the env at import, so each case loads its own copy.
const themeFor = async (value) => {
  process.env.UI_THEME = value;
  return (await import(`../src/config/tenant.js?ui_theme=${encodeURIComponent(value)}`)).uiConfig().ui_theme;
};

test('UI_THEME turns the Carbon design on only for the exact value', async () => {
  assert.equal(await themeFor('carbon'), 'carbon');
  assert.equal(await themeFor(' Carbon '), 'carbon');
  assert.equal(await themeFor(''), 'default');
  assert.equal(await themeFor('blue'), 'default');
});
