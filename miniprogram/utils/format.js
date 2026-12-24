// utils/format.js - 格式化工具

const { DIFFICULTY, GOALS } = require('./constants')

/**
 * 格式化日期 YYYY-MM-DD
 */
function formatDate(date) {
  if (!date) return ''
  const d = typeof date === 'object' ? date : new Date(date)
  if (isNaN(d.getTime())) return ''
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * 格式化日期时间 YYYY-MM-DD HH:mm
 */
function formatDateTime(date) {
  if (!date) return ''
  const d = typeof date === 'object' ? date : new Date(date)
  if (isNaN(d.getTime())) return ''
  const dateStr = formatDate(d)
  const hours = String(d.getHours()).padStart(2, '0')
  const minutes = String(d.getMinutes()).padStart(2, '0')
  return `${dateStr} ${hours}:${minutes}`
}

/**
 * 相对时间（刚刚、x分钟前、x小时前、x天前）
 */
function timeAgo(date) {
  if (!date) return ''
  const d = typeof date === 'object' ? date : new Date(date)
  if (isNaN(d.getTime())) return ''
  const diff = Date.now() - d.getTime()
  const minute = 60 * 1000
  const hour = 60 * minute
  const day = 24 * hour
  const week = 7 * day
  const month = 30 * day

  if (diff < minute) return '刚刚'
  if (diff < hour) return `${Math.floor(diff / minute)}分钟前`
  if (diff < day) return `${Math.floor(diff / hour)}小时前`
  if (diff < week) return `${Math.floor(diff / day)}天前`
  if (diff < month) return `${Math.floor(diff / week)}周前`
  return formatDate(d)
}

/**
 * 格式化时长（分钟 → 小时x分）
 */
function formatDuration(minutes) {
  if (!minutes || minutes <= 0) return '0分钟'
  if (minutes < 60) return `${minutes}分钟`
  const hours = Math.floor(minutes / 60)
  const mins = minutes % 60
  return mins > 0 ? `${hours}小时${mins}分钟` : `${hours}小时`
}

/**
 * 获取难度标签
 */
function getDifficultyLabel(value) {
  const item = Object.values(DIFFICULTY).find(d => d.value === value)
  return item ? item.label : '未知'
}

/**
 * 获取难度颜色
 */
function getDifficultyColor(value) {
  const item = Object.values(DIFFICULTY).find(d => d.value === value)
  return item ? item.color : '#999'
}

/**
 * 获取训练目标标签
 */
function getGoalLabel(value) {
  const item = Object.values(GOALS).find(g => g.value === value)
  return item ? item.label : '通用'
}

/**
 * 格式化数字（1000 → 1k）
 */
function formatNumber(num) {
  if (num >= 10000) return `${(num / 10000).toFixed(1)}w`
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`
  return String(num)
}

/**
 * 生成唯一ID
 */
function genId() {
  return `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
}

/**
 * 深拷贝
 */
function deepClone(obj) {
  if (obj === null || typeof obj !== 'object') return obj
  if (obj instanceof Date) return new Date(obj)
  if (obj instanceof Array) return obj.map(item => deepClone(item))
  const cloned = {}
  Object.keys(obj).forEach(key => {
    cloned[key] = deepClone(obj[key])
  })
  return cloned
}

/**
 * 防抖
 */
function debounce(fn, delay = 500) {
  let timer = null
  return function (...args) {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn.apply(this, args), delay)
  }
}

/**
 * 节流
 */
function throttle(fn, delay = 500) {
  let lastTime = 0
  return function (...args) {
    const now = Date.now()
    if (now - lastTime >= delay) {
      lastTime = now
      fn.apply(this, args)
    }
  }
}

module.exports = {
  formatDate,
  formatDateTime,
  timeAgo,
  formatDuration,
  getDifficultyLabel,
  getDifficultyColor,
  getGoalLabel,
  formatNumber,
  genId,
  deepClone,
  debounce,
  throttle
}
