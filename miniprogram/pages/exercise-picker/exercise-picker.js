// pages/exercise-picker/exercise-picker.js
const { api } = require('../../utils/cloud')
const { getDifficultyLabel, getDifficultyColor } = require('../../utils/format')
const { MUSCLE_GROUPS } = require('../../utils/constants')

Page({
  data: {
    allExercises: [],
    filteredExercises: [],
    selectedIds: [],
    selectedExercises: [],
    loading: true,
    searchKeyword: '',
    activeGroup: 'all',
    muscleGroups: [{ label: '全部', value: 'all' }]
  },

  onLoad(options) {
    // 解析已选中的动作ID
    let selectedIds = []
    if (options.selected) {
      try {
        selectedIds = JSON.parse(decodeURIComponent(options.selected))
      } catch (e) {
        console.error('parse selected error:', e)
      }
    }
    this.setData({ selectedIds })

    // 初始化肌群列表
    const groups = [{ label: '全部', value: 'all' }]
    Object.keys(MUSCLE_GROUPS).forEach(key => {
      groups.push({ label: MUSCLE_GROUPS[key], value: key })
    })
    this.setData({ muscleGroups: groups })

    this.loadExercises()
  },

  async loadExercises() {
    try {
      this.setData({ loading: true })
      const data = await api.getExercises({ limit: 100 })
      const exercises = (data || []).map(item => ({
        ...item,
        difficultyLabel: getDifficultyLabel(item.difficulty),
        difficultyColor: getDifficultyColor(item.difficulty),
        selected: this.data.selectedIds.includes(item._id)
      }))

      // 初始化已选动作数据
      const selectedExercises = exercises.filter(e => e.selected)

      this.setData({
        allExercises: exercises,
        filteredExercises: exercises,
        selectedExercises,
        loading: false
      })
    } catch (err) {
      console.error('loadExercises:', err)
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
  },

  onSearch(e) {
    this.setData({ searchKeyword: e.detail.value })
    this.filterExercises()
  },

  onClearSearch() {
    this.setData({ searchKeyword: '' })
    this.filterExercises()
  },

  onGroupTap(e) {
    this.setData({ activeGroup: e.currentTarget.dataset.value })
    this.filterExercises()
  },

  filterExercises() {
    const { allExercises, searchKeyword, activeGroup, selectedIds } = this.data
    let filtered = allExercises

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

    filtered = filtered.map(item => ({
      ...item,
      selected: selectedIds.includes(item._id)
    }))

    this.setData({ filteredExercises: filtered })
  },

  onToggleSelect(e) {
    const { id } = e.currentTarget.dataset
    const { selectedIds, allExercises } = this.data
    const exercise = allExercises.find(e => e._id === id)
    if (!exercise) return

    let newIds
    let newExercises

    if (selectedIds.includes(id)) {
      newIds = selectedIds.filter(sid => sid !== id)
      newExercises = this.data.selectedExercises.filter(e => e._id !== id)
    } else {
      newIds = [...selectedIds, id]
      newExercises = [...this.data.selectedExercises, exercise]
    }

    this.setData({
      selectedIds: newIds,
      selectedExercises: newExercises
    })

    this.filterExercises()
  },

  onConfirm() {
    const { selectedExercises } = this.data
    if (selectedExercises.length === 0) {
      wx.showToast({ title: '请至少选择一个动作', icon: 'none' })
      return
    }

    // 获取页面栈
    const pages = getCurrentPages()
    const prevPage = pages[pages.length - 2]
    if (prevPage && prevPage.onExercisePicked) {
      prevPage.onExercisePicked(selectedExercises)
    }
    wx.navigateBack()
  },

  onRemoveSelected(e) {
    const { id } = e.currentTarget.dataset
    const { selectedIds, selectedExercises } = this.data
    this.setData({
      selectedIds: selectedIds.filter(sid => sid !== id),
      selectedExercises: selectedExercises.filter(e => e._id !== id)
    })
    this.filterExercises()
  }
})
