const METRICS = [
  { key: 'weight', label: '体重', unit: 'kg', decimals: 1, direction: 'neutral', hint: '结合体脂和骨骼肌一起看，比单看体重更准确' },
  { key: 'bodyFatRate', label: '体脂率', unit: '%', decimals: 1, direction: 'lower', hint: '参考范围因性别、年龄和训练目标而异' },
  { key: 'skeletalMuscle', label: '骨骼肌', unit: 'kg', decimals: 1, direction: 'higher', hint: '关注长期变化，不必纠结一两天的波动' },
  { key: 'bmi', label: 'BMI', unit: '', decimals: 1, direction: 'lower', hint: '成人常用参考范围为 18.5–23.9' }
]

function numberValue(value) {
  if (value === '' || value === null || value === undefined) return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function formatValue(value, metric) {
  const num = numberValue(value)
  if (num === null) return '--'
  return num.toFixed(metric.decimals)
}

function sortByDate(records) {
  return (records || []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
}

function getMetricDefinition(key) {
  return METRICS.find(item => item.key === key) || METRICS[0]
}

function buildChartPoints(values) {
  if (!values.length) return { points: '', circles: [], min: 0, max: 0 }
  const minValue = Math.min(...values)
  const maxValue = Math.max(...values)
  const spread = maxValue - minValue
  const padding = spread > 0 ? spread * 0.2 : Math.max(Math.abs(maxValue) * 0.04, 0.5)
  const lower = minValue - padding
  const upper = maxValue + padding
  const range = upper - lower || 1
  const points = values.map((value, index) => {
    const x = values.length === 1 ? 320 : 40 + index * (560 / (values.length - 1))
    const y = 220 - ((value - lower) / range) * 180
    return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }
  })
  return {
    points: points.map(point => `${point.x},${point.y}`).join(' '),
    circles: points.map((point, index) => ({ ...point, index, last: index === points.length - 1 })),
    min: lower,
    max: upper
  }
}

function buildMetricSummary(records, key) {
  const metric = getMetricDefinition(key)
  const chronological = sortByDate(records)
    .map(item => ({ ...item, value: numberValue(item[key]) }))
    .filter(item => item.value !== null)
  const latest = chronological[chronological.length - 1] || null
  const previous = chronological[chronological.length - 2] || null
  const delta = latest && previous ? Math.round((latest.value - previous.value) * 10) / 10 : null
  const recent = chronological.slice(-12)
  const values = recent.map(item => item.value)
  const chart = buildChartPoints(values)
  return {
    ...metric,
    value: latest ? formatValue(latest.value, metric) : '--',
    rawValue: latest ? latest.value : null,
    delta,
    deltaText: delta === null ? '暂无对比' : `${delta > 0 ? '+' : ''}${delta.toFixed(metric.decimals)}${metric.unit}`,
    deltaClass: delta === null || delta === 0 || metric.direction === 'neutral' ? 'neutral' : ((metric.direction === 'lower' && delta < 0) || (metric.direction === 'higher' && delta > 0)) ? 'positive' : 'attention',
    latestDate: latest ? latest.date : '',
    previousDate: previous ? previous.date : '',
    chart,
    history: chronological.slice().reverse(),
    total: chronological.length,
    hasData: chronological.length > 0
  }
}

function buildBodySummaries(records) {
  const result = {}
  METRICS.forEach(metric => { result[metric.key] = buildMetricSummary(records, metric.key) })
  return result
}

module.exports = { METRICS, getMetricDefinition, formatValue, buildMetricSummary, buildBodySummaries }
