import React, {useLayoutEffect, useRef} from 'react';
import {Button, Empty, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
const {Text} = Typography;

const number = (value, unit) =>
  Number(value).toLocaleString('zh-CN', {
    maximumFractionDigits: unit === 'CNY' ? 2 : 3,
    minimumFractionDigits: unit === 'CNY' ? 2 : 0
  });

// The same points feed the chart, its accessible summary and the detail drawer.
// A missing business record stays null: it is never plotted as a zero event.
export function SignedBarChart({points, unit, onOpen}) {
  const scrollRef = useRef(null);
  const pointSignature = points.map(p => `${p.key || p.label}:${p.value}`).join('|');
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const showLatest = () => {
      if (el.scrollWidth > el.clientWidth) el.scrollLeft = el.scrollWidth - el.clientWidth;
    };
    showLatest();
    const observer = new ResizeObserver(showLatest);
    observer.observe(el);
    return () => observer.disconnect();
  }, [pointSignature]);
  const shown = points.filter(p => p.value !== null && Number.isFinite(Number(p.value)));
  if (!shown.length) return <Empty description="所选范围没有可追溯的业务记录，暂无趋势" />;
  // Geometry is in SVG user units of the viewBox, taken from tokens.chart like the colours from tokens.token.
  const chart = tokens.chart,
    {width, height} = chart,
    left = chart.marginLeft,
    right = chart.marginRight,
    top = chart.marginTop,
    plot = height - top - chart.marginBottom;
  const min = Math.min(0, ...shown.map(p => Number(p.value))),
    max = Math.max(0, ...shown.map(p => Number(p.value)));
  const low = min === max ? min - 1 : min,
    high = min === max ? max + 1 : max;
  const y = value => top + ((high - value) / (high - low)) * plot,
    zero = y(0);
  const step = (width - left - right) / points.length,
    barWidth = Math.min(chart.barMaxWidth, step * chart.barRatio);
  const ticks = [...new Set([low, 0, high])];
  return (
    <div className="dashboard-chart-scroll" ref={scrollRef}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`带零基线的数值柱图，单位${unit}`}>
        {ticks.map(value => (
          <g key={value}>
            <line
              x1={left}
              x2={width - right}
              y1={y(value)}
              y2={y(value)}
              stroke={value === 0 ? tokens.token.colorTextSecondary : tokens.token.colorBorder}
              strokeDasharray={value === 0 ? undefined : chart.gridDash}
            />
            <text
              x={left - chart.tickGap}
              y={y(value) + chart.tickBaseline}
              textAnchor="end"
              fill={tokens.token.colorTextSecondary}
              fontSize={chart.labelSize}
            >
              {number(value, unit)}
            </text>
          </g>
        ))}
        {points.map((point, index) => {
          const x = left + step * (index + 0.5),
            value = point.value,
            available = value !== null && Number.isFinite(Number(value)),
            yValue = available ? y(Number(value)) : zero,
            negative = available && Number(value) < 0;
          return (
            <g key={point.key || point.label}>
              {available ? (
                <g
                  className="dashboard-chart-point"
                  role="button"
                  tabIndex={0}
                  aria-label={`查看${point.label}明细：${number(value, unit)} ${unit}`}
                  onClick={() => onOpen(point)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onOpen(point);
                    }
                  }}
                >
                  <title>{`${point.label}：${number(value, unit)} ${unit}；${point.rows?.length || 0} 条来源记录`}</title>
                  {Number(value) === 0 ? (
                    <circle cx={x} cy={zero} r={chart.pointRadius} fill={tokens.token.colorInfo} />
                  ) : (
                    <rect
                      x={x - barWidth / 2}
                      y={Math.min(zero, yValue)}
                      width={barWidth}
                      height={Math.max(chart.minBarHeight, Math.abs(zero - yValue))}
                      rx={chart.barRadius}
                      fill={negative ? tokens.token.colorError : tokens.token.colorPrimary}
                    />
                  )}
                  <rect
                    x={x - (step * chart.hitRatio) / 2}
                    y={top}
                    width={step * chart.hitRatio}
                    height={plot}
                    fill="transparent"
                  />
                </g>
              ) : (
                <text
                  x={x}
                  y={zero - chart.tickGap}
                  textAnchor="middle"
                  fill={tokens.token.colorTextSecondary}
                  fontSize={chart.noteSize}
                >
                  无记录
                </text>
              )}
              <text
                x={x}
                y={height - chart.axisLabelOffset}
                textAnchor="middle"
                fill={tokens.token.colorText}
                fontSize={chart.labelSize}
              >
                {point.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="dashboard-chart-accessible" aria-label="图表数据与明细入口">
        {points.map(point => (
          <Button
            key={point.key || point.label}
            type="link"
            disabled={point.value === null}
            onClick={() => onOpen(point)}
          >
            {point.label}：{point.value === null ? '无记录' : `${number(point.value, unit)} ${unit}`}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function MetricBars({metrics, unit, onOpen}) {
  const rows = metrics.filter(Boolean),
    maximum = Math.max(0, ...rows.map(m => Math.max(0, Number(m.value) || 0)));
  if (!rows.length) return <Empty description="当前授权下无可展示指标" />;
  return (
    <div className="dashboard-comparison" role="list">
      {rows.map(m => (
        <div className="dashboard-comparison-row" role="listitem" key={m.key}>
          <div className="dashboard-comparison-meta">
            <Text>{m.title}</Text>
            <Button type="link" onClick={() => onOpen(m.key)} aria-label={`查看${m.title}明细`}>
              {m.value === null ? m.emptyLabel || '未测算' : `${number(m.value, unit)} ${unit}`}
            </Button>
          </div>
          <div className="dashboard-comparison-track" aria-hidden="true">
            <span
              style={{
                width: m.value === null || !maximum ? '0%' : `${(Math.max(0, Number(m.value)) / maximum) * 100}%`
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
