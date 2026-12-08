// @vitest-environment happy-dom
// TimeChart / OverviewChart own their canvas's chart: made on mount, made again when humidity
// comes or goes, destroyed on unmount. Chart.js itself is stood in for (no canvas in happy-dom).
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

const charts = vi.hoisted(() => ({
  made: [] as { humidity: boolean; window?: HTMLElement; onZoom?: () => void }[],
  destroyed: 0,
  overviews: { made: 0, synced: 0, destroyed: 0 },
}));

vi.mock('../src/ui/charts', () => ({
  createTimeChart: (_canvas: HTMLCanvasElement, opts: { humidity: boolean; window?: HTMLElement; onZoom?: () => void }) => {
    charts.made.push(opts);
    return { id: charts.made.length };
  },
  destroyChart: (c: unknown) => {
    if (c) charts.destroyed++;
  },
  createOverview: () => {
    charts.overviews.made++;
    return { sync: () => charts.overviews.synced++, destroy: () => charts.overviews.destroyed++ };
  },
}));

import OverviewChart from '../src/components/OverviewChart.vue';
import TimeChart from '../src/components/TimeChart.vue';

describe('TimeChart', () => {
  it('makes the chart on mount, again when humidity changes, and destroys it on unmount', async () => {
    const w = mount(TimeChart, { props: { humidity: false, height: 300 }, slots: { controls: '<span class="ctl">x</span>' } });
    expect(charts.made).toHaveLength(1);
    expect(charts.made[0].humidity).toBe(false);
    expect(charts.made[0].window).toBeInstanceOf(HTMLElement); // the shown-range text above the chart
    expect(w.emitted('ready')).toHaveLength(1);
    expect(w.find('.ctl').exists()).toBe(true);
    expect(w.get('.position-relative').attributes('style')).toContain('height: 300px');

    await w.setProps({ humidity: true });
    expect(charts.made).toHaveLength(2);
    expect(charts.made[1].humidity).toBe(true);
    expect(charts.destroyed).toBe(1);
    expect(w.emitted('ready')).toHaveLength(2);
    expect((w.vm as unknown as { chart: { id: number } }).chart.id).toBe(2);

    charts.made[1].onZoom?.();
    expect(w.emitted('zoom')).toHaveLength(1);

    w.unmount();
    expect(charts.destroyed).toBe(2);
  });
});

describe('OverviewChart', () => {
  it('made on mount, sync() passes through, destroyed on unmount', () => {
    const options = { points: () => [], shown: () => ({ min: 0, max: 1 }), setRange: () => {}, reset: () => {} };
    const w = mount(OverviewChart, { props: { options, title: 'All readings' } });
    expect(charts.overviews.made).toBe(1);
    (w.vm as unknown as { sync(): void }).sync();
    expect(charts.overviews.synced).toBe(1);
    expect(w.attributes('title')).toBe('All readings');
    w.unmount();
    expect(charts.overviews.destroyed).toBe(1);
  });
});
