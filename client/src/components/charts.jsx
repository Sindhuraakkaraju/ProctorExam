// Interactive charts (Chart.js) with tooltips and legends, responsive and theme-aware.
// They only draw the data passed in — empty data shows an explanatory empty state, never
// placeholder numbers.
import { useMemo } from 'react';
import {
  ArcElement, BarElement, CategoryScale, Chart as ChartJS, Filler, Legend, LineElement, LinearScale, PointElement, Tooltip,
} from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { useTheme } from '../theme.jsx';

ChartJS.register(ArcElement, BarElement, CategoryScale, Filler, Legend, LineElement, LinearScale, PointElement, Tooltip);

export const PALETTE = ['#6366f1', '#1e40af', '#8b5cf6', '#0ea5e9', '#14b8a6', '#f59e0b', '#f43f5e', '#22c55e', '#64748b', '#ec4899'];
export const GOOD = '#22a35d';
export const BAD = '#e04555';
export const NEUTRAL = '#94a3b8';

function useChartTheme() {
  const { resolved } = useTheme();
  return useMemo(() => {
    const css = getComputedStyle(document.documentElement);
    const v = (n, f) => css.getPropertyValue(n).trim() || f;
    return {
      dark: resolved === 'dark',
      grid: v('--chart-grid', '#e8ebf3'),
      text: v('--chart-text', '#5b6684'),
      surface: v('--surface', '#fff'),
      heading: v('--heading', '#0d1b3e'),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved]);
}

function base(t, { legend = true, stacked = false, percent = false, horizontal = false, yTitle, xTitle } = {}) {
  const valueAxis = {
    beginAtZero: true,
    stacked,
    grid: { color: t.grid, drawTicks: false },
    border: { display: false },
    ticks: { color: t.text, padding: 8, precision: 0, callback: percent ? (v) => `${v}%` : undefined },
    ...(percent ? { max: 100 } : {}),
    title: yTitle ? { display: true, text: yTitle, color: t.text, font: { size: 11 } } : undefined,
  };
  const catAxis = {
    stacked,
    grid: { display: false },
    border: { color: t.grid },
    ticks: { color: t.text, maxRotation: 0, autoSkip: true, callback(value) { const l = this.getLabelForValue(value); return typeof l === 'string' && l.length > 18 ? `${l.slice(0, 17)}…` : l; } },
    title: xTitle ? { display: true, text: xTitle, color: t.text, font: { size: 11 } } : undefined,
  };
  return {
    responsive: true,
    maintainAspectRatio: false,
    indexAxis: horizontal ? 'y' : 'x',
    animation: { duration: 500 },
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: legend, position: 'bottom', labels: { color: t.text, usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 14, font: { size: 12 } } },
      tooltip: {
        backgroundColor: t.dark ? '#1b2642' : '#0d1b3e', titleColor: '#fff', bodyColor: '#e3e8f4', borderColor: t.dark ? '#33416a' : '#0d1b3e', borderWidth: 1,
        padding: 10, cornerRadius: 8, displayColors: true, boxPadding: 4,
        callbacks: percent ? { label: (c) => ` ${c.dataset.label}: ${c.formattedValue}%` } : undefined,
      },
    },
    scales: horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
  };
}

function Empty({ text }) {
  return <div className="chart-empty">{text || 'No data for the selected filters yet. Charts fill in as students submit exams.'}</div>;
}

export function BarChart({ labels, datasets, height = '', stacked, percent, horizontal, legend, empty, yTitle, xTitle, ariaLabel }) {
  const t = useChartTheme();
  const has = labels?.length && datasets.some((d) => d.data.some((x) => Number(x) > 0));
  const data = useMemo(() => ({
    labels,
    datasets: datasets.map((d, i) => ({ borderRadius: 6, maxBarThickness: 46, backgroundColor: d.color || PALETTE[i % PALETTE.length], ...d })),
  }), [labels, datasets]);
  return (
    <div className={`chart-box ${height}`} role="img" aria-label={ariaLabel || 'Bar chart'}>
      {has ? <Bar data={data} options={base(t, { stacked, percent, horizontal, legend: legend ?? datasets.length > 1, yTitle, xTitle })} /> : <Empty text={empty} />}
    </div>
  );
}

export function LineChart({ labels, datasets, height = '', percent, area, empty, yTitle, ariaLabel, legend }) {
  const t = useChartTheme();
  const has = labels?.length && datasets.some((d) => d.data.some((x) => x !== null && x !== undefined));
  const data = useMemo(() => ({
    labels,
    datasets: datasets.map((d, i) => {
      const c = d.color || PALETTE[i % PALETTE.length];
      return { borderColor: c, backgroundColor: area ? `${c}26` : c, pointBackgroundColor: c, pointRadius: labels.length > 30 ? 0 : 3.5, pointHoverRadius: 6, borderWidth: 2.5, tension: 0.35, fill: Boolean(area), spanGaps: true, ...d };
    }),
  }), [labels, datasets, area]);
  return (
    <div className={`chart-box ${height}`} role="img" aria-label={ariaLabel || 'Line chart'}>
      {has ? <Line data={data} options={base(t, { percent, legend: legend ?? datasets.length > 1, yTitle })} /> : <Empty text={empty} />}
    </div>
  );
}

export function DoughnutChart({ labels, values, colors, height = '', empty, centerLabel, ariaLabel }) {
  const t = useChartTheme();
  const total = values.reduce((s, x) => s + (Number(x) || 0), 0);
  const data = useMemo(() => ({ labels, datasets: [{ data: values, backgroundColor: colors || PALETTE, borderColor: t.surface, borderWidth: 3, hoverOffset: 6 }] }), [labels, values, colors, t.surface]);
  const options = {
    responsive: true, maintainAspectRatio: false, cutout: '68%',
    plugins: {
      legend: { position: 'bottom', labels: { color: t.text, usePointStyle: true, pointStyle: 'circle', boxWidth: 8, padding: 14 } },
      tooltip: { backgroundColor: t.dark ? '#1b2642' : '#0d1b3e', padding: 10, cornerRadius: 8, callbacks: { label: (c) => ` ${c.label}: ${c.formattedValue} (${total ? Math.round((c.raw / total) * 100) : 0}%)` } },
    },
  };
  return (
    <div className={`chart-box ${height}`} role="img" aria-label={ariaLabel || 'Doughnut chart'} style={{ position: 'relative' }}>
      {total ? (
        <>
          <Doughnut data={data} options={options} />
          {centerLabel && <div style={{ position: 'absolute', inset: '0 0 44px 0', display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}><div><div style={{ fontSize: '1.5rem', fontWeight: 750, color: 'var(--heading)' }}>{centerLabel.value}</div><div className="xs muted">{centerLabel.text}</div></div></div>}
        </>
      ) : <Empty text={empty} />}
    </div>
  );
}

export const shortDate = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
