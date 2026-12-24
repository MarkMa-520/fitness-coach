// pages/exercise/exercise.js
const { api } = require('../../utils/cloud')
const { getDifficultyLabel, getDifficultyColor } = require('../../utils/format')
const { MUSCLE_GROUPS } = require('../../utils/constants')

Page({
  data: {
    exercises: [],
    filteredExercises: [],
    loading: true,
    searchKeyword: '',
    activeGroup: 'all',
    muscleGroups: [{ label: '全部', value: 'all' }],
    currentExercise: null,
    showDetail: false
  },

  onLoad(options) {
    // 初始化肌群筛选列表
    const groups = [{ label: '全部', value: 'all' }]
    Object.keys(MUSCLE_GROUPS).forEach(key => {
      groups.push({ label: MUSCLE_GROUPS[key], value: key })
    })
    this.setData({ muscleGroups: groups })

    this.loadExercises()

    // 如果有传入id，直接查看详情
    if (options.id) {
      this.loadExerciseDetail(options.id)
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 })
    }
  },

  async loadExercises() {
    try {
      this.setData({ loading: true })
      const data = await api.getExercises({ limit: 50 })
      const exercises = (data || []).map(item => ({
        ...item,
        difficultyLabel: getDifficultyLabel(item.difficulty),
        difficultyColor: getDifficultyColor(item.difficulty)
      }))
      this.setData({
        exercises,
        filteredExercises: exercises,
        loading: false
      })
    } catch (err) {
      console.error('loadExercises:', err)
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
  },

  async loadExerciseDetail(id) {
    try {
      const data = await api.getExercises({ action: 'detail', exerciseId: id })
      if (data) {
        const exercise = Array.isArray(data) ? data[0] : data
        this.setData({
          currentExercise: {
            ...exercise,
            difficultyLabel: getDifficultyLabel(exercise.difficulty),
            difficultyColor: getDifficultyColor(exercise.difficulty)
          },
          showDetail: true
        })
      }
    } catch (err) {
      console.error('loadExerciseDetail:', err)
    }
  },

  onSearch(e) {
    const keyword = e.detail.value
    this.setData({ searchKeyword: keyword })
    this.filterExercises()
  },

  onClearSearch() {
    this.setData({ searchKeyword: '' })
    this.filterExercises()
  },

  onGroupTap(e) {
    const { value } = e.currentTarget.dataset
    this.setData({ activeGroup: value })
    this.filterExercises()
  },

  filterExercises() {
    const { exercises, searchKeyword, activeGroup } = this.data
    let filtered = exercises

    if (activeGroup !== 'all') {
      filtered = filtered.filter(item => item.muscleGroupKey === activeGroup)
    }

    if (searchKeyword) {
      const kw = searchKeyword.toLowerCase()
      filtered = filtered.filter(item =>
        item.name.toLowerCase().includes(kw) ||
        (item.muscleGroup && item.muscleGroup.includes(searchKeyword))
      )
    }

    this.setData({ filteredExercises: filtered })
  },

  // 组件触发自定义 tap 事件，数据在 e.detail 中
  onExerciseTap(e) {
    const exercise = e.detail.exercise
    if (exercise && exercise._id) {
      this.loadExerciseDetail(exercise._id)
    }
  },

  onCloseDetail() {
    this.setData({ showDetail: false, currentExercise: null })
  },

  onAddToPlan() {
    wx.showToast({ title: '请从计划页添加', icon: 'none' })
  },

  onPullDownRefresh() {
    this.loadExercises().then(() => {
      wx.stopPullDownRefresh()
    })
  }
})
