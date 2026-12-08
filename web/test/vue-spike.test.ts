// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import App from '../src/App.vue';

describe('Vue toolchain (rewrite phase 1)', () => {
  it('compiles and renders a BootstrapVueNext component', () => {
    const w = mount(App, { props: { label: 'Vue' } });
    const badge = w.get('.badge');
    expect(badge.text()).toBe('Vue');
    expect(badge.classes()).toContain('text-bg-secondary');
  });
});
