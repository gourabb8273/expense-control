import { useState, useEffect, useMemo } from 'react';
import { Pie } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  ArcElement,
  Tooltip,
  Legend,
} from 'chart.js';
import { api } from '../services/api';
import { aggregateByTag } from '../utils/aggregateByTag';
import { formatSharePct } from '../utils/formatSharePct';
import PrivacyAmountInput from './PrivacyAmountInput';
import { useFormatMoney } from '../utils/formatMoney';
import { guessLiquid, isLiquid, liquiditySplit } from '../utils/analytics';

ChartJS.register(ArcElement, Tooltip, Legend);

const MONTH_NAMES = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PIE_COLORS = ['#22c55e', '#3b82f6', '#f97316', '#a855f7', '#ec4899', '#eab308', '#0ea5e9', '#14b8a6'];

function cloneItems(list) {
  return (list || []).map((i) => {
    const item = {
      name: i.name ?? '',
      value: Number(i.value) || 0,
      tag: i.tag ?? '',
    };
    // Optional invested amount (assets). Empty = treated as the same as current value.
    if (Number(i.invested) > 0) item.invested = Number(i.invested);
    if (typeof i.liquid === 'boolean') item.liquid = i.liquid;
    return item;
  });
}

function TagField({ value, options, onChange, placeholder }) {
  const optionNames = options.map((t) => t.name);
  const trimmed = (value || '').trim();
  const orphanTag = trimmed && !optionNames.includes(trimmed);

  return (
    <div className="bs-field bs-field-tag">
      <span className="bs-field-label bs-field-label-tag">
        <span className="bs-tag-icon" aria-hidden="true">⌁</span>
        Tag
      </span>
      <select
        className="balance-sheet-tag-select"
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        title="Group line items under this tag"
      >
        <option value="">{placeholder}</option>
        {orphanTag && (
          <option value={trimmed}>{trimmed}</option>
        )}
        {options.map((t) => (
          <option key={t._id} value={t.name}>
            {t.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function BalanceSheetLineRow({
  item,
  index,
  tagOptions,
  onUpdate,
  onRemove,
  namePlaceholder,
  showInvested = false,
}) {
  return (
    <div className={`balance-sheet-row${showInvested ? ' has-invested' : ''}`}>
      <div className="bs-field bs-field-name">
        <span className="bs-field-label">Line item</span>
        <input
          type="text"
          className="bs-field-name-input"
          value={item.name}
          onChange={(e) => onUpdate(index, 'name', e.target.value)}
          placeholder={namePlaceholder}
          aria-label="Line item name"
        />
      </div>
      <TagField
        value={item.tag}
        options={tagOptions}
        onChange={(v) => onUpdate(index, 'tag', v)}
        placeholder="Tag"
      />
      <div className="bs-field bs-field-value">
        <span className="bs-field-label">{showInvested ? 'Current value (₹)' : 'Value (₹)'}</span>
        <PrivacyAmountInput
          className="bs-field-value-input"
          min="0"
          step="1"
          inputMode="numeric"
          value={item.value || ''}
          onChange={(e) => onUpdate(index, 'value', e.target.value)}
          placeholder="Amount"
          aria-label="Value in rupees"
        />
      </div>
      {showInvested && (
        <button
          type="button"
          className={`bs-liquid-toggle ${isLiquid(item) ? 'is-liquid' : 'is-locked'}${typeof item.liquid === 'boolean' ? '' : ' is-guess'}`}
          onClick={() => onUpdate(index, 'liquid', !isLiquid(item))}
          title={`${isLiquid(item) ? 'Liquid: can be withdrawn easily' : 'Locked: not easy to withdraw (e.g. PPF, EPF)'}${typeof item.liquid === 'boolean' ? '' : ' · guessed from the name, tap to change'}`}
          aria-pressed={isLiquid(item)}
        >
          {isLiquid(item) ? '💧 Liquid' : '🔒 Locked'}
        </button>
      )}
      {showInvested && (
        <div className="bs-field bs-field-invested">
          <span className="bs-field-label">Invested (₹)</span>
          <PrivacyAmountInput
            className="bs-field-value-input"
            min="0"
            step="1"
            inputMode="numeric"
            value={item.invested || ''}
            onChange={(e) => onUpdate(index, 'invested', e.target.value)}
            placeholder={item.value ? `${Number(item.value).toLocaleString('en-IN')} (same)` : 'Same as value'}
            aria-label="Invested amount in rupees (optional)"
          />
        </div>
      )}
      <button
        type="button"
        className="link-btn danger small bs-field-remove"
        onClick={() => onRemove(index)}
        title="Remove row"
        aria-label="Remove row"
      >
        ✕
      </button>
    </div>
  );
}

function ChartBreakdownList({ items, labelKey, total }) {
  const { inr } = useFormatMoney();
  if (!items?.length || !total) return null;
  return (
    <div className="chart-list-wrapper">
      <ul className="chart-list">
        {items.map((item) => {
          const value = Number(item.value) || 0;
          const pct = formatSharePct(value, total);
          return (
            <li key={item[labelKey]} className="chart-list-row">
              <span className="chart-list-label">{item[labelKey]}</span>
              <span className="chart-list-value">
                {inr(value)} ({pct}%)
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BalanceSheetSection({ year, month, onSaved, onMetaChange, tagsRefreshKey = 0 }) {
  const { inr, chartLabel, hideAmounts } = useFormatMoney();
  const [assets, setAssets] = useState([]);
  const [debts, setDebts] = useState([]);
  const [assetTags, setAssetTags] = useState([]);
  const [debtTags, setDebtTags] = useState([]);
  const [carriedFrom, setCarriedFrom] = useState(null);
  const [saved, setSaved] = useState(false);
  const [savedAt, setSavedAt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api
      .get('/categories')
      .then((res) => {
        if (cancelled) return;
        const list = res.data.categories || [];
        setAssetTags(list.filter((c) => c.type === 'asset'));
        setDebtTags(list.filter((c) => c.type === 'debt'));
      })
      .catch(() => {
        if (!cancelled) {
          setAssetTags([]);
          setDebtTags([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tagsRefreshKey]);

  useEffect(() => {
    if (!year || !month) return undefined;
    let cancelled = false;
    setLoading(true);
    setError('');
    (async () => {
      try {
        const res = await api.get('/balance-sheet', { params: { year, month } });
        if (cancelled) return;
        setAssets(cloneItems(res.data.assets));
        setDebts(cloneItems(res.data.debts));
        setCarriedFrom(res.data.carriedFrom || null);
        setSaved(res.data.saved || false);
        setSavedAt(res.data.savedAt || null);
      } catch (err) {
        if (!cancelled) {
          setError(err.response?.data?.message || 'Failed to load balance sheet');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [year, month, tagsRefreshKey]);

  const totalAssets = assets.reduce((s, i) => s + (Number(i.value) || 0), 0);
  // Invested falls back to current value when not entered
  const totalInvested = assets.reduce((s, i) => s + (Number(i.invested) > 0 ? Number(i.invested) : Number(i.value) || 0), 0);
  const totalDebts = debts.reduce((s, i) => s + (Number(i.value) || 0), 0);
  const netWorth = totalAssets - totalDebts;

  useEffect(() => {
    onMetaChange?.({
      saved,
      carried: !!carriedFrom,
      savedAt,
      totalAssets,
      totalDebts,
      netWorth,
    });
  }, [totalAssets, totalDebts, netWorth, saved, carriedFrom, savedAt, onMetaChange]);

  const assetsWithValue = assets.filter((a) => (a.name || '').trim() && (Number(a.value) || 0) > 0);
  const debtsWithValue = debts.filter((d) => (d.name || '').trim() && (Number(d.value) || 0) > 0);

  const assetsByTag = useMemo(() => aggregateByTag(assetsWithValue), [assetsWithValue]);
  const debtsByTag = useMemo(() => aggregateByTag(debtsWithValue), [debtsWithValue]);

  const buildPie = (rows) => ({
    labels: rows.map((r) => r.tag),
    datasets: [{
      data: rows.map((r) => r.value),
      backgroundColor: PIE_COLORS,
      borderWidth: 0,
    }],
  });

  const pieOptions = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom' },
        datalabels: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.raw || 0;
              const total = ctx.dataset.data.reduce((s, x) => s + x, 0);
              const pct = formatSharePct(v, total);
              return `${chartLabel(v)} (${pct}%)`;
            },
          },
        },
      },
    }),
    [chartLabel, hideAmounts]
  );

  const addAsset = () => setAssets([...assets, { name: '', value: 0, tag: '' }]);
  const addDebt = () => setDebts([...debts, { name: '', value: 0, tag: '' }]);

  const updateAsset = (index, field, val) => {
    const next = [...assets];
    next[index] = {
      ...next[index],
      [field]: field === 'value' ? Number(val) || 0 : field === 'invested' ? (Number(val) > 0 ? Number(val) : undefined) : val,
    };
    // Tapping back to the guessed value clears the flag, so the line keeps following the name/tag guess
    if (field === 'liquid' && val === guessLiquid(next[index])) delete next[index].liquid;
    setAssets(next);
  };
  const updateDebt = (index, field, val) => {
    const next = [...debts];
    next[index] = {
      ...next[index],
      [field]: field === 'value' ? Number(val) || 0 : field === 'invested' ? (Number(val) > 0 ? Number(val) : undefined) : val,
    };
    setDebts(next);
  };

  const removeAsset = (index) => setAssets(assets.filter((_, i) => i !== index));
  const removeDebt = (index) => setDebts(debts.filter((_, i) => i !== index));

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      const sentAssets = assets.filter((a) => (a.name || '').trim());
      const res = await api.put('/balance-sheet', {
        year,
        month,
        assets: sentAssets,
        debts: debts.filter((d) => (d.name || '').trim()),
      });
      // If the server is still running older code it silently drops "Invested": tell the user instead of losing it quietly
      const sentInvested = sentAssets.some((a) => Number(a.invested) > 0);
      const keptInvested = (res.data?.assets || []).some((a) => Number(a.invested) > 0);
      if (sentInvested && !keptInvested) {
        setError(
          'Saved, but the server did not store the “Invested” amounts. The backend is still running older code: restart it (or redeploy) and save again.'
        );
      }
      setSaved(true);
      setCarriedFrom(null);
      setSavedAt(new Date().toISOString());
      onSaved?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const monthLabel = MONTH_NAMES[month] || month;
  const assetsTagPie = assetsByTag.length > 0 ? buildPie(assetsByTag) : null;
  const debtsTagPie = debtsByTag.length > 0 ? buildPie(debtsByTag) : null;
  const hasAssetTags = assetsWithValue.some((a) => (a.tag || '').trim());
  const hasDebtTags = debtsWithValue.some((d) => (d.tag || '').trim());

  return (
    <div className="card balance-sheet-card">
      <div className="balance-sheet-header">
        <button
          type="button"
          className="section-header-toggle"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          <span className="section-header-chevron" aria-hidden="true">
            {expanded ? '▾' : '▸'}
          </span>
          <h2>Balance sheet · {monthLabel} {year}</h2>
          {!expanded && (totalAssets > 0 || totalDebts > 0) && (
            <span className="pill section-header-summary">
              Net {inr(netWorth)}
            </span>
          )}
        </button>
        <div className="balance-sheet-header-badges">
          {carriedFrom && (
            <span className="pill carried-pill">
              Carried from {MONTH_NAMES[carriedFrom.month]} {carriedFrom.year}
            </span>
          )}
          {saved && !carriedFrom && (
            <span className="pill saved-pill">
              Saved{savedAt ? ` · ${new Date(savedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
            </span>
          )}
        </div>
      </div>

      {expanded && (
        <>
          <p className="muted small">
            Add assets and debts with optional tags (e.g. Gold for multiple gold items). Manage tags under{' '}
            <strong>Manage categories → Asset tags / Debt tags</strong>.
          </p>

          {loading && <p className="muted small">Loading…</p>}
          {error && <div className="error-banner">{error}</div>}

          {!loading && (
            <>
              <div className="balance-sheet-grid">
                <div className="balance-sheet-column">
                  <h3>Assets</h3>
                  {assets.map((item, i) => (
                    <BalanceSheetLineRow
                      key={`a-${i}`}
                      item={item}
                      index={i}
                      tagOptions={assetTags}
                      onUpdate={updateAsset}
                      onRemove={removeAsset}
                      namePlaceholder="e.g. Gold coin 2gm 22k"
                      showInvested
                    />
                  ))}
                  <button type="button" className="ghost-btn small" onClick={addAsset}>+ Add asset</button>
                  <div className="balance-sheet-total">
                    <span>Total assets</span>
                    <strong>{inr(totalAssets)}</strong>
                  </div>
                  {totalAssets > 0 && (() => {
                    const lq = liquiditySplit(assets);
                    return (
                      <div className="bs-liquid-line">
                        <span>💧 Liquid {inr(lq.liquid)} ({Math.round(lq.liquidPct)}%)</span>
                        <span>🔒 Locked {inr(lq.locked)}</span>
                      </div>
                    );
                  })()}
                  {totalAssets > 0 && (
                    <div className={`bs-gain-line ${totalAssets - totalInvested >= 0 ? 'up' : 'down'}`}>
                      <span>Invested {inr(totalInvested)}</span>
                      <strong>
                        {totalAssets - totalInvested >= 0 ? '▲ ' : '▼ '}
                        {inr(Math.abs(totalAssets - totalInvested))}
                        {totalInvested > 0 && ` (${(((totalAssets - totalInvested) / totalInvested) * 100).toFixed(1)}%)`}
                      </strong>
                    </div>
                  )}
                </div>
                <div className="balance-sheet-column">
                  <h3>Debts / Liabilities</h3>
                  {debts.map((item, i) => (
                    <BalanceSheetLineRow
                      key={`d-${i}`}
                      item={item}
                      index={i}
                      tagOptions={debtTags}
                      onUpdate={updateDebt}
                      onRemove={removeDebt}
                      namePlaceholder="e.g. Home loan"
                    />
                  ))}
                  <button type="button" className="ghost-btn small" onClick={addDebt}>+ Add debt</button>
                  <div className="balance-sheet-total">
                    <span>Total debts</span>
                    <strong>{inr(totalDebts)}</strong>
                  </div>
                </div>
              </div>
              <div className="balance-sheet-net">
                <span>Net worth</span>
                <strong className={netWorth >= 0 ? 'positive' : 'negative'}>
                  {inr(netWorth)}
                </strong>
              </div>

              {(assetsWithValue.length > 0 || debtsWithValue.length > 0) && (
                <div className="balance-sheet-charts">
                  {assetsWithValue.length > 0 && (
                    <div className="balance-sheet-chart-card">
                      <h3>Assets by line item</h3>
                      <div className="balance-sheet-chart-wrap">
                        <Pie
                          data={{
                            labels: assetsWithValue.map((a) => a.name || '—'),
                            datasets: [{
                              data: assetsWithValue.map((a) => Number(a.value) || 0),
                              backgroundColor: PIE_COLORS,
                              borderWidth: 0,
                            }],
                          }}
                          options={pieOptions}
                        />
                      </div>
                      <p className="chart-total">Total: {inr(totalAssets)}</p>
                      <ChartBreakdownList
                        items={assetsWithValue.map((a) => ({
                          name: a.name || '—',
                          value: Number(a.value) || 0,
                        }))}
                        labelKey="name"
                        total={totalAssets}
                      />
                    </div>
                  )}
                  {debtsWithValue.length > 0 && (
                    <div className="balance-sheet-chart-card">
                      <h3>Debts by line item</h3>
                      <div className="balance-sheet-chart-wrap">
                        <Pie
                          data={{
                            labels: debtsWithValue.map((d) => d.name || '—'),
                            datasets: [{
                              data: debtsWithValue.map((d) => Number(d.value) || 0),
                              backgroundColor: PIE_COLORS.slice().reverse(),
                              borderWidth: 0,
                            }],
                          }}
                          options={pieOptions}
                        />
                      </div>
                      <p className="chart-total">Total: {inr(totalDebts)}</p>
                      <ChartBreakdownList
                        items={debtsWithValue.map((d) => ({
                          name: d.name || '—',
                          value: Number(d.value) || 0,
                        }))}
                        labelKey="name"
                        total={totalDebts}
                      />
                    </div>
                  )}
                  {hasAssetTags && assetsTagPie && (
                    <div className="balance-sheet-chart-card">
                      <h3>Assets by tag</h3>
                      <div className="balance-sheet-chart-wrap">
                        <Pie data={assetsTagPie} options={pieOptions} />
                      </div>
                      <p className="chart-total">Total: {inr(totalAssets)}</p>
                      <ChartBreakdownList
                        items={assetsByTag}
                        labelKey="tag"
                        total={totalAssets}
                      />
                    </div>
                  )}
                  {hasDebtTags && debtsTagPie && (
                    <div className="balance-sheet-chart-card">
                      <h3>Debts by tag</h3>
                      <div className="balance-sheet-chart-wrap">
                        <Pie data={debtsTagPie} options={pieOptions} />
                      </div>
                      <p className="chart-total">Total: {inr(totalDebts)}</p>
                      <ChartBreakdownList
                        items={debtsByTag}
                        labelKey="tag"
                        total={totalDebts}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="balance-sheet-actions">
                <button type="button" className="primary-btn" onClick={handleSave} disabled={saving}>
                  {saving ? 'Saving…' : 'Save balance sheet'}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

export default BalanceSheetSection;
