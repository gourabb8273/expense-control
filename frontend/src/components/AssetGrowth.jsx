import { useMemo, useState } from 'react';
import { useFormatMoney } from '../utils/formatMoney';
import { MONTH_LABELS, assetGrowth, assetGrowthBy, colorFor, isLiquid, liquiditySplit } from '../utils/analytics';
import { VxCard, Segmented, Legend, EmptyChart } from './charts/ChartKit';
import { niceFloor } from './charts/chartUtils';
import LineAreaChart from './charts/LineAreaChart';

const pctText = (p) => `${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}%`;

/** Invested vs current value for one month's assets, by tag or by line item. */
export function AssetGrowthCard({ assets, title, subtitle, collapseId }) {
  const { inr, compact, hideAmounts } = useFormatMoney();
  const [key, setKey] = useState('tag');
  const rows = useMemo(() => assetGrowthBy(assets, key), [assets, key]);
  const t = assetGrowth(assets);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.value, r.invested)));
  return (
    <VxCard
      collapseId={collapseId}
      title={title || 'Invested vs current value'}
      subtitle={
        subtitle ||
        (hideAmounts
          ? `${pctText(t.pct)} overall`
          : `${compact(t.invested)} invested → ${compact(t.current)} now · ${t.gain >= 0 ? '+' : '−'}${compact(Math.abs(t.gain))} (${pctText(t.pct)})`)
      }
      right={<Segmented value={key} onChange={setKey} options={[{ value: 'tag', label: 'By tag' }, { value: 'name', label: 'By item' }]} />}
      wide
    >
      {rows.length ? (
        <>
          <ul className="ag-list">
            {rows.map((r) => (
              <li key={r.name}>
                <span className="ag-top">
                  <span className="ag-name">
                    <i style={{ background: colorFor(r.name) }} />
                    {r.name}
                  </span>
                  <span className={`ag-pct ${r.gain >= 0 ? 'up' : 'down'}`}>{r.invested > 0 ? pctText(r.pct) : ''}</span>
                </span>
                <span className="ag-bars" aria-hidden="true">
                  <span className="ag-bar inv" style={{ width: `${(r.invested / max) * 100}%` }} />
                  <span className="ag-bar cur" style={{ width: `${(r.value / max) * 100}%`, background: colorFor(r.name) }} />
                </span>
                {!hideAmounts && (
                  <span className="ag-vals">
                    {inr(Math.round(r.invested))} → <b>{inr(Math.round(r.value))}</b>
                    <em className={r.gain >= 0 ? 'up' : 'down'}>
                      {' '}
                      {r.gain >= 0 ? '+' : '−'}
                      {compact(Math.abs(r.gain))}
                    </em>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <Legend items={[{ label: 'Invested (grey)', color: '#64748b' }, { label: 'Current value (colour)', color: '#22c55e' }]} />
          {!t.hasInvested && (
            <p className="vx-hint">Tip: add “Invested” next to each asset in the balance sheet. Until then invested = current value, so growth shows 0%.</p>
          )}
        </>
      ) : (
        <EmptyChart text="No assets recorded." />
      )}
    </VxCard>
  );
}

/** Month-by-month total invested vs current value for a year. byMonth: 12 × { assets } | null */
export function AssetGrowthTrend({ byMonth, stop = 12, title, collapseId }) {
  const { inr, compact, hideAmounts } = useFormatMoney();
  const fmt = (v) => inr(Math.round(v));
  const rows = byMonth.map((m, i) => (i < stop && m && (m.assets || []).length ? assetGrowth(m.assets) : null));
  const known = rows.filter(Boolean);
  if (!known.length) return null;
  const last = known[known.length - 1];
  const cur = rows.map((r) => (r ? r.current : null));
  const inv = rows.map((r) => (r ? r.invested : null));
  const lo = Math.min(...known.map((r) => Math.min(r.current, r.invested)));
  return (
    <VxCard
      collapseId={collapseId}
      title={title || 'Growth over the year'}
      subtitle={
        hideAmounts
          ? `Now ${pctText(last.pct)} over invested`
          : `Now ${compact(last.current)} vs ${compact(last.invested)} invested (${pctText(last.pct)})`
      }
      wide
    >
      <LineAreaChart
        labels={MONTH_LABELS}
        series={[
          { key: 'inv', label: 'Invested', color: '#94a3b8', values: inv, stopAt: stop, width: 2, dashed: true },
          { key: 'cur', label: 'Current value', color: '#22c55e', values: cur, stopAt: stop, area: true, endDot: true, width: 2.75 },
        ]}
        format={fmt}
        compact={compact}
        hideAmounts={hideAmounts}
        yMin={niceFloor(lo * 0.9)}
      />
      <Legend items={[{ label: 'Current value', color: '#22c55e' }, { label: 'Invested', color: '#94a3b8', dashed: true }]} />
      <div className="ag-month-chips">
        {rows.map((r, i) =>
          r ? (
            <span key={i} className={`nw-debt-step ${r.gain >= 0 ? 'good' : 'bad'}`}>
              {MONTH_LABELS[i]} {pctText(r.pct)}
            </span>
          ) : null
        )}
      </div>
    </VxCard>
  );
}

/** How much of your assets you could get to quickly (liquid) vs locked-in (PPF, EPF, property…). */
export function LiquidityCard({ assets, debts = 0, title, collapseId }) {
  const { inr, compact, hideAmounts } = useFormatMoney();
  const fmt = (v) => inr(Math.round(v));
  const lq = liquiditySplit(assets);
  const liquidItems = assets.filter((a) => isLiquid(a) && Number(a.value) > 0).sort((a, b) => b.value - a.value);
  const lockedItems = assets.filter((a) => !isLiquid(a) && Number(a.value) > 0).sort((a, b) => b.value - a.value);
  if (!lq.total) return null;
  const liquidNet = lq.liquid - debts;
  return (
    <VxCard
      collapseId={collapseId}
      title={title || 'Liquid vs locked'}
      subtitle={
        hideAmounts
          ? `${Math.round(lq.liquidPct)}% of assets are liquid`
          : `${compact(lq.liquid)} of ${compact(lq.total)} is liquid (${Math.round(lq.liquidPct)}%)`
      }
      wide
    >
      <div className="flow-bar">
        <span className="flow-seg is-active" style={{ width: `${lq.liquidPct}%`, background: '#06b6d4' }} />
        <span className="flow-seg is-active" style={{ width: `${100 - lq.liquidPct}%`, background: '#a855f7' }} />
      </div>
      <div className="lq-cols">
        <div>
          <h4 className="lq-head liquid">💧 Liquid · {hideAmounts ? `${Math.round(lq.liquidPct)}%` : compact(lq.liquid)}</h4>
          <ul className="lq-list">
            {liquidItems.map((a) => (
              <li key={`l-${a.name}`}>
                <span>{a.name}</span>
                <b>{fmt(a.value)}</b>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="lq-head locked">🔒 Locked · {hideAmounts ? `${Math.round(100 - lq.liquidPct)}%` : compact(lq.locked)}</h4>
          <ul className="lq-list">
            {lockedItems.map((a) => (
              <li key={`k-${a.name}`}>
                <span>{a.name}</span>
                <b>{fmt(a.value)}</b>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {debts > 0 && !hideAmounts && (
        <p className="vx-hint">
          Liquid minus debts: <b className={liquidNet >= 0 ? 'lq-good' : 'lq-bad'}>{fmt(liquidNet)}</b> (what you could free up today after clearing all debts)
        </p>
      )}
      <p className="vx-hint">Mark each asset 💧 Liquid or 🔒 Locked in the balance sheet. PPF, EPF, NPS, property etc. are guessed as locked.</p>
    </VxCard>
  );
}
