import React, { useMemo, useState } from 'react';
import styled from 'styled-components';
import { NS } from '@/constants/classes';
import { formatCurrencyAmount } from '@/containers/SimpleBookkeeping/dateRanges';

export interface MonthlyFlowPoint {
  key: string;
  label: string;
  fullLabel: string;
  income: number;
  spending: number;
  net: number;
}

interface IncomeSpendingChartProps {
  points: MonthlyFlowPoint[];
  currencyCode: string;
}

const CHART_HEIGHT = 230;
const PADDING_TOP = 16;
const PADDING_BOTTOM = 34;
const PADDING_LEFT = 64;
const PADDING_RIGHT = 16;

export function IncomeSpendingChart({
  points,
  currencyCode,
}: IncomeSpendingChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const { maxVal, yTicks, plotHeight } = useMemo(() => {
    const rawMax = points.reduce(
      (max, p) => Math.max(max, Math.max(0, p.income), Math.max(0, p.spending)),
      0,
    );
    const niceMax = rawMax > 0 ? computeNiceCeiling(rawMax) : 1000;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => niceMax * ratio);
    return {
      maxVal: niceMax,
      yTicks: ticks,
      plotHeight: CHART_HEIGHT - PADDING_TOP - PADDING_BOTTOM,
    };
  }, [points]);

  if (points.length === 0) {
    return (
      <EmptyChart>
        No monthly data for this period yet. Once you categorize deposits or
        expenses, your monthly Income vs. Spending bars will appear here.
      </EmptyChart>
    );
  }

  const slotWidth = Math.max(
    54,
    Math.min(86, 680 / Math.max(points.length, 1)),
  );
  const svgWidth = Math.max(
    520,
    PADDING_LEFT + PADDING_RIGHT + points.length * slotWidth,
  );
  const plotWidth = svgWidth - PADDING_LEFT - PADDING_RIGHT;
  const barWidth = Math.max(10, Math.min(22, slotWidth * 0.28));
  const barGap = 4;
  const hoveredPoint = hoveredIndex !== null ? points[hoveredIndex] : null;

  const yForValue = (val: number) => {
    const clamped = Math.max(0, val);
    return PADDING_TOP + plotHeight - (clamped / maxVal) * plotHeight;
  };

  return (
    <ChartOuter>
      <LegendRow>
        <LegendItems>
          <LegendItem>
            <LegendDot $color="#238551" />
            <span>Money In (Income)</span>
          </LegendItem>
          <LegendItem>
            <LegendDot $color="#cd4246" />
            <span>Money Out (Spending)</span>
          </LegendItem>
        </LegendItems>

        {hoveredPoint ? (
          <HoverReadout>
            <strong>{hoveredPoint.fullLabel}:</strong>
            <span className="in">
              In {formatCurrencyAmount(hoveredPoint.income, currencyCode)}
            </span>
            <span className="sep">·</span>
            <span className="out">
              Out {formatCurrencyAmount(hoveredPoint.spending, currencyCode)}
            </span>
            <span className="sep">·</span>
            <span className={hoveredPoint.net >= 0 ? 'in' : 'out'}>
              Net {hoveredPoint.net >= 0 ? '+' : ''}
              {formatCurrencyAmount(hoveredPoint.net, currencyCode)}
            </span>
          </HoverReadout>
        ) : (
          <HoverHint>Hover over any month to see exact totals</HoverHint>
        )}
      </LegendRow>

      <SvgScroll>
        <svg
          width="100%"
          viewBox={`0 0 ${svgWidth} ${CHART_HEIGHT}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="Monthly Income vs Spending bar chart"
        >
          {/* Horizontal gridlines & Y-axis labels */}
          {yTicks.map((tick, idx) => {
            const y = yForValue(tick);
            return (
              <g key={idx}>
                <line
                  x1={PADDING_LEFT}
                  y1={y}
                  x2={PADDING_LEFT + plotWidth}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity={idx === 0 ? 0.22 : 0.1}
                  strokeDasharray={idx === 0 ? undefined : '3 3'}
                />
                <text
                  x={PADDING_LEFT - 10}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="currentColor"
                  opacity={0.6}
                >
                  {formatCurrencyAmount(tick, currencyCode, true)}
                </text>
              </g>
            );
          })}

          {/* Monthly grouped bars */}
          {points.map((point, index) => {
            const groupCenterX =
              PADDING_LEFT +
              (index + 0.5) * (plotWidth / Math.max(points.length, 1));
            const incomeVal = Math.max(0, point.income);
            const spendingVal = Math.max(0, point.spending);

            const incomeY = yForValue(incomeVal);
            const incomeH = Math.max(
              incomeVal > 0 ? 2 : 0,
              PADDING_TOP + plotHeight - incomeY,
            );

            const spendingY = yForValue(spendingVal);
            const spendingH = Math.max(
              spendingVal > 0 ? 2 : 0,
              PADDING_TOP + plotHeight - spendingY,
            );

            const isHovered = hoveredIndex === index;
            const slotX =
              PADDING_LEFT + index * (plotWidth / Math.max(points.length, 1));
            const slotW = plotWidth / Math.max(points.length, 1);

            return (
              <g
                key={point.key}
                onMouseEnter={() => setHoveredIndex(index)}
                onMouseLeave={() => setHoveredIndex(null)}
                style={{ cursor: 'pointer' }}
              >
                {/* Hover highlight column */}
                <rect
                  x={slotX + 2}
                  y={PADDING_TOP}
                  width={Math.max(0, slotW - 4)}
                  height={plotHeight}
                  rx={6}
                  fill="currentColor"
                  fillOpacity={isHovered ? 0.06 : 0}
                />

                {/* Income bar */}
                {incomeH > 0 && (
                  <rect
                    x={groupCenterX - barWidth - barGap / 2}
                    y={incomeY}
                    width={barWidth}
                    height={incomeH}
                    rx={3}
                    fill={isHovered ? '#1c6e42' : '#238551'}
                  />
                )}

                {/* Spending bar */}
                {spendingH > 0 && (
                  <rect
                    x={groupCenterX + barGap / 2}
                    y={spendingY}
                    width={barWidth}
                    height={spendingH}
                    rx={3}
                    fill={isHovered ? '#ac2f33' : '#cd4246'}
                  />
                )}

                {/* X-axis month label */}
                <text
                  x={groupCenterX}
                  y={CHART_HEIGHT - 12}
                  textAnchor="middle"
                  fontSize="11.5"
                  fontWeight={isHovered ? 700 : 500}
                  fill="currentColor"
                  opacity={isHovered ? 1 : 0.7}
                >
                  {point.label}
                </text>
              </g>
            );
          })}
        </svg>
      </SvgScroll>
    </ChartOuter>
  );
}

function computeNiceCeiling(value: number): number {
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  const normalized = value / magnitude;
  if (normalized <= 1.2) return 1.2 * magnitude;
  if (normalized <= 1.5) return 1.5 * magnitude;
  if (normalized <= 2) return 2 * magnitude;
  if (normalized <= 2.5) return 2.5 * magnitude;
  if (normalized <= 3) return 3 * magnitude;
  if (normalized <= 4) return 4 * magnitude;
  if (normalized <= 5) return 5 * magnitude;
  if (normalized <= 6) return 6 * magnitude;
  if (normalized <= 8) return 8 * magnitude;
  return 10 * magnitude;
}

const ChartOuter = styled.div`
  color: var(--color-dashboard-topbar-title-text, #1c2127);

  .${NS}-dark & {
    color: #f6f7f9;
  }
`;

const LegendRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
  min-height: 22px;
`;

const LegendItems = styled.div`
  display: flex;
  align-items: center;
  gap: 16px;
  font-size: 12.5px;
`;

const LegendItem = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
`;

const LegendDot = styled.span<{ $color: string }>`
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: ${({ $color }) => $color};
  display: inline-block;
`;

const HoverReadout = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  flex-wrap: wrap;

  .in {
    color: #1c6e42;
    font-weight: 600;
  }

  .out {
    color: #ac2f33;
    font-weight: 600;
  }

  .sep {
    opacity: 0.4;
  }

  .${NS}-dark & {
    .in {
      color: #72ca9b;
    }

    .out {
      color: #fa999c;
    }
  }
`;

const HoverHint = styled.span`
  font-size: 12px;
  color: var(--color-gray2, #738091);
`;

const SvgScroll = styled.div`
  width: 100%;
  overflow-x: auto;
`;

const EmptyChart = styled.div`
  padding: 40px 20px;
  text-align: center;
  font-size: 13.5px;
  color: var(--color-gray1, #5f6b7c);

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;
