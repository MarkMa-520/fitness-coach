// pages/plan-edit/plan-edit.js
const { api, resolveImageUrl } = require('../../utils/cloud')
const { isLoggedIn } = require('../../utils/auth')
const { deepClone, formatDuration, getDifficultyLabel, getGoalLabel } = require('../../utils/format')
const { DIFFICULTY, GOALS, PLAN_TEMPLATES } = require('../../utils/constants')

Page({
  data: {
    isEdit: false,
    planId: '',
    memberId: '',
    isCoachMode: false,
    plan: {
      name: '',
      goal: 'strength',
      difficulty: 2,
      duration: 45,
      description: '',
      exercises: [],
      status: 'draft',
      assessmentId: ''
    },
    goalOptions: [],
    difficultyOptions: [],
    assessment: null,
    assessmentSuggestion: '',
    latestUpload: null,
    loading: false,
    saving: false
  },

  onLoad(options) {
    // 初始化选项
    const goalOptions = Object.values(GOALS).map(g => ({
      label: g.label,
      value: g.value,
      active: false
    }))
    const difficultyOptions = Object.values(DIFFICULTY).map(d => ({
      label: d.label,
      value: d.value,
      active: false
    }))

    this.setData({
      goalOptions,
      difficultyOptions,
      isEdit: !!options.id,
      planId: options.id || '',
      memberId: options.memberId || '',
      isCoachMode: !!options.memberId
    })

    if (options.id) {
      this.loadPlan(options.id)
    } else {
      this.updateActiveOptions()
    }
  },

  onShow() {
    const { isCoachMode, memberId, isEdit } = this.data
    if (!isCoachMode || !memberId) return
    // 从录入体测页返回时自动刷新数值与最新体测单原图
    if (!isEdit) this.loadLatestAssessment(memberId)
    this.loadLatestUpload(memberId)
  },

  async loadLatestUpload(memberId) {
    try {
      const list = await api.assessmentUploads({ action: 'listByMember', memberId })
      const latest = list && list[0]
      if (!latest) return this.setData({ latestUpload: null })
      const imageUrl = await resolveImageUrl(latest.fileID)
      this.setData({
        latestUpload: {
          id: latest._id,
          testDate: latest.testDate || '',
          imageUrl,
          note: latest.note || '',
          status: latest.status || 'pending'
        }
      })
    } catch (err) {
      console.warn('loadLatestUpload:', err)
    }
  },

  onPreviewUpload() {
    const url = this.data.latestUpload && this.data.latestUpload.imageUrl
    if (!url) return wx.showToast({ title: '图片暂不可用', icon: 'none' })
    if (String(url).startsWith('data:')) {
      try {
        const tempPath = `${wx.env.USER_DATA_PATH}/assessment-${Date.now()}.jpg`
        wx.getFileSystemManager().writeFileSync(tempPath, url.split(',')[1], 'base64')
        return wx.previewImage({ current: tempPath, urls: [tempPath] })
      } catch (err) {
        console.error('preview upload:', err)
        return wx.showToast({ title: '图片预览失败', icon: 'none' })
      }
    }
    wx.previewImage({ current: url, urls: [url] })
  },

  onInputFromUpload() {
    wx.navigateTo({ url: `/pages/assessment-edit/assessment-edit?memberId=${this.data.memberId}` })
  },

  onViewUploads() {
    wx.navigateTo({ url: '/pages/assessment-inbox/assessment-inbox' })
  },

  updateActiveOptions() {
    const { plan } = this.data
    const goalOptions = this.data.goalOptions.map(g => ({
      ...g,
      active: g.value === plan.goal
    }))
    const difficultyOptions = this.data.difficultyOptions.map(d => ({
      ...d,
      active: d.value === plan.difficulty
    }))
    this.setData({ goalOptions, difficultyOptions })
  },

  async loadPlan(id) {
    try {
      this.setData({ loading: true })
      const data = await api.getPlan({ action: 'detail', planId: id })
      if (data && (Array.isArray(data) ? data.length > 0 : true)) {
        const plan = Array.isArray(data) ? data[0] : data
        const sourceExercises = plan.exercises || (plan.days && plan.days[0] ? plan.days[0].exercises : []) || []
        const formattedPlan = {
          ...plan,
          exercises: sourceExercises.map((ex, idx) => {
            const exId = ex.exerciseId || ex._id || ex.id || `legacy-${Date.now()}-${idx}`
            return {
              ...ex,
              exerciseId: exId,
              custom: ex.custom === true || String(exId).startsWith('custom-'),
              reps: ex.reps == null ? '12' : String(ex.reps),
              weight: ex.weight != null ? String(ex.weight) : (ex.rm != null ? String(ex.rm) : ''),
              _index: idx + 1,
              difficultyLabel: getDifficultyLabel(ex.difficulty),
              difficultyColor: this.getDiffColor(ex.difficulty)
            }
          })
        }
        this.setData({ plan: formattedPlan, memberId: plan.memberId || this.data.memberId })
        this.updateActiveOptions()
        if (plan.assessmentId) {
          this.loadAssessmentDetail(plan.assessmentId)
        } else if (plan.memberId) {
          this.loadLatestAssessment(plan.memberId)
        }
      }
      this.setData({ loading: false })
    } catch (err) {
      console.error('loadPlan:', err)
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
  },

  async loadLatestAssessment(memberId) {
    try {
      const assessment = await api.assessments({ action: 'latest', memberId })
      if (assessment) {
        const suggestion = this.suggestGoalByAssessment(assessment)
        this.setData({ assessment, assessmentSuggestion: suggestion })
        // 如果还没有手动选择目标，根据体测自动推荐
        if (!this.data.plan.goal || this.data.plan.goal === 'strength') {
          const recommendedGoal = this.getRecommendedGoal(assessment)
          this.setData({ 'plan.goal': recommendedGoal })
          this.updateActiveOptions()
        }
      }
    } catch (err) {
      console.error('loadLatestAssessment:', err)
    }
  },

  async loadAssessmentDetail(assessmentId) {
    try {
      const assessment = await api.assessments({ action: 'detail', assessmentId })
      if (assessment) {
        this.setData({
          assessment,
          assessmentSuggestion: this.suggestGoalByAssessment(assessment)
        })
      }
    } catch (err) {
      console.error('loadAssessmentDetail:', err)
    }
  },

  // 根据体测推荐训练目标
  getRecommendedGoal(assessment) {
    const { bodyFatRate, bmi, skeletalMuscle, weight, height } = assessment

    // 女性体脂率 > 30% 或 BMI >= 24：优先减脂
    if (bodyFatRate > 30 || bmi >= 24) {
      return 'weight_loss'
    }

    // 体重偏低或 BMI < 18.5：增肌力量
    if (bmi < 18.5 || skeletalMuscle < 18) {
      return 'strength'
    }

    // 体脂正常但肌肉量偏低：增肌
    if (skeletalMuscle < 20) {
      return 'strength'
    }

    // 体脂和肌肉都正常：综合耐力
    return 'endurance'
  },

  // 生成体测建议文案
  suggestGoalByAssessment(assessment) {
    const { bodyFatRate, bmi, skeletalMuscle, weight, height, fatControl, muscleControl } = assessment
    const parts = []

    if (bodyFatRate > 30) parts.push(`体脂率 ${bodyFatRate}% 偏高，建议以减脂为主`)
    else if (bodyFatRate > 25) parts.push(`体脂率 ${bodyFatRate}% 处于正常偏高，可适当减脂`)
    else parts.push(`体脂率 ${bodyFatRate}% 正常`)

    if (bmi >= 24) parts.push(`BMI ${bmi} 偏高`)
    else if (bmi < 18.5) parts.push(`BMI ${bmi} 偏低，需增肌`)
    else parts.push(`BMI ${bmi} 正常`)

    if (skeletalMuscle < 20) parts.push(`骨骼肌 ${skeletalMuscle}kg 有提升空间，建议加入力量训练`)

    if (fatControl < 0) parts.push(`建议减脂 ${Math.abs(fatControl)}kg`)
    if (muscleControl > 0) parts.push(`建议增肌 ${muscleControl}kg`)

    const goalMap = {
      weight_loss: '减脂塑形',
      strength: '增肌力量',
      endurance: '耐力心肺',
      flexibility: '柔韧拉伸',
      rehab: '康复训练'
    }
    const recommended = this.getRecommendedGoal(assessment)
    parts.push(`推荐目标：${goalMap[recommended]}`)

    return parts.join('；')
  },

  // 跳转到体测录入
  onAddAssessment() {
    const { memberId } = this.data
    wx.navigateTo({
      url: `/pages/assessment-edit/assessment-edit?memberId=${memberId}`
    })
  },

  // 查看体测记录列表
  onViewAssessments() {
    const { memberId } = this.data
    wx.navigateTo({
      url: `/pages/assessment-list/assessment-list?memberId=${memberId}`
    })
  },

  getDiffColor(value) {
    const item = Object.values(DIFFICULTY).find(d => d.value === value)
    return item ? item.color : '#999'
  },

  onInputChange(e) {
    const { field } = e.currentTarget.dataset
    this.setData({ [`plan.${field}`]: e.detail.value })
  },

  onGoalTap(e) {
    const { value } = e.currentTarget.dataset
    this.setData({ 'plan.goal': value })
    this.updateActiveOptions()
  },

  onDifficultyTap(e) {
    const { value } = e.currentTarget.dataset
    this.setData({ 'plan.difficulty': value })
    this.updateActiveOptions()
  },

  onDurationChange(e) {
    this.setData({ 'plan.duration': e.detail.value })
  },

  onTemplateTap() {
    wx.showActionSheet({
      itemList: PLAN_TEMPLATES.map(t => t.name),
      success: (res) => {
        const template = PLAN_TEMPLATES[res.tapIndex]
        this.setData({
          'plan.name': template.name,
          'plan.goal': template.goal,
          'plan.difficulty': template.difficulty,
          'plan.duration': template.duration
        })
        this.updateActiveOptions()
        wx.showToast({ title: '已应用模板', icon: 'success' })
      }
    })
  },

  // 计划动作与动作库解耦：既可自由填写，也可从动作库快速选择
  onAddExercise() {
    wx.showActionSheet({
      itemList: ['自定义动作（自由填写）', '从动作库选择'],
      success: (res) => {
        if (res.tapIndex === 0) {
          this.onAddCustomExercise()
        } else if (res.tapIndex === 1) {
          const { exercises } = this.data.plan
          const ids = exercises.map(e => e.exerciseId || e._id || e.id)
            .filter(id => id && !String(id).startsWith('custom-'))
          wx.navigateTo({
            url: `/pages/exercise-picker/exercise-picker?selected=${encodeURIComponent(JSON.stringify(ids))}`
          })
        }
      }
    })
  },

  onAddCustomExercise() {
    const exercises = (this.data.plan.exercises || []).slice()
    exercises.push({
      exerciseId: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: '',
      sets: 3,
      reps: '12',
      rest: 60,
      weight: '',
      notes: '',
      custom: true,
      _index: exercises.length + 1
    })
    this.setData({ 'plan.exercises': exercises })
  },

  onExerciseFieldChange(e) {
    const { index, field } = e.currentTarget.dataset
    this.setData({ [`plan.exercises[${index}].${field}`]: e.detail.value })
  },

  // 从动作库选中后追加到当前列表，不覆盖已自由填写的动作；选中项同样可编辑
  onExercisePicked(exercises) {
    const current = (this.data.plan.exercises || []).map(ex => ({
      ...ex,
      exerciseId: ex.exerciseId || ex._id || ex.id || `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    }))
    const picked = (exercises || []).map(ex => ({
      exerciseId: ex._id || ex.id || `lib-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: ex.name || '',
      category: ex.category || ex.muscleGroup || '',
      level: ex.level || '',
      sets: ex.sets || 3,
      reps: ex.reps || '12',
      rest: ex.rest || 60,
      weight: ex.weight != null ? String(ex.weight) : (ex.rm != null ? String(ex.rm) : ''),
      notes: ex.notes || '',
      custom: false,
      difficultyLabel: getDifficultyLabel(ex.difficulty),
      difficultyColor: this.getDiffColor(ex.difficulty)
    }))
    const merged = [...current, ...picked].map((ex, idx) => ({ ...ex, _index: idx + 1 }))
    this.setData({ 'plan.exercises': merged })
  },

  onExerciseDelete(e) {
    const { index } = e.currentTarget.dataset
    wx.showModal({
      title: '确认删除',
      content: '确定要从计划中移除这个动作吗？',
      success: (res) => {
        if (res.confirm) {
          const exercises = this.data.plan.exercises.filter((_, i) => i !== index)
            .map((ex, idx) => ({ ...ex, _index: idx + 1 }))
          this.setData({ 'plan.exercises': exercises })
        }
      }
    })
  },

  onMoveUp(e) {
    const { index } = e.currentTarget.dataset
    if (index === 0) return
    const exercises = deepClone(this.data.plan.exercises)
    ;[exercises[index - 1], exercises[index]] = [exercises[index], exercises[index - 1]]
    exercises.forEach((ex, idx) => { ex._index = idx + 1 })
    this.setData({ 'plan.exercises': exercises })
  },

  onMoveDown(e) {
    const { index } = e.currentTarget.dataset
    const exercises = this.data.plan.exercises
    if (index === exercises.length - 1) return
    const newExercises = deepClone(exercises)
    ;[newExercises[index], newExercises[index + 1]] = [newExercises[index + 1], newExercises[index]]
    newExercises.forEach((ex, idx) => { ex._index = idx + 1 })
    this.setData({ 'plan.exercises': newExercises })
  },

  onSave() {
    const { plan, isEdit, planId, memberId } = this.data

    if (!plan.name.trim()) {
      wx.showToast({ title: '请输入计划名称', icon: 'none' })
      return
    }
    if (plan.exercises.some(ex => !String(ex.name || '').trim())) {
      wx.showToast({ title: '请填写动作名称或删除空白动作', icon: 'none' })
      return
    }
    if (plan.exercises.length === 0) {
      wx.showModal({
        title: '提示',
        content: '计划中还没有动作，确定要保存吗？',
        success: (res) => {
          if (res.confirm) this.doSave(plan, isEdit, planId, memberId)
        }
      })
      return
    }
    this.doSave(plan, isEdit, planId, memberId)
  },

  async doSave(plan, isEdit, planId, memberId) {
    try {
      this.setData({ saving: true })
      const saveData = {
        action: isEdit ? 'update' : 'create',
        ...plan,
        // 教练保存先进入草稿箱，审核发布后会员端才显示「进行中」
        status: isEdit ? (plan.status || 'draft') : 'draft',
        days: [{ day: 1, title: '第1天', exercises: plan.exercises || [] }],
        memberId: memberId || undefined,
        assessmentId: plan.assessmentId || undefined
      }
      if (isEdit) {
        saveData.planId = planId
      }
      await api.createPlan(saveData)
      this.setData({ saving: false })
      wx.showModal({
        title: '已保存到草稿箱',
        content: '计划需教练在草稿箱审核并发布后，会员端才会显示「进行中」。现在去草稿箱吗？',
        confirmText: '去草稿箱',
        cancelText: '返回',
        success: (res) => {
          const query = `tab=draft${memberId ? '&memberId=' + memberId : ''}`
          if (res.confirm) wx.redirectTo({ url: `/pages/plan/plan?${query}` })
          else wx.navigateBack()
        }
      })
    } catch (err) {
      console.error('savePlan:', err)
      wx.showToast({ title: '保存失败', icon: 'none' })
      this.setData({ saving: false })
    }
  },

  onPreview() {
    const { plan } = this.data
    const durationText = formatDuration(plan.duration)
    const goalLabel = getGoalLabel(plan.goal)
    const diffLabel = getDifficultyLabel(plan.difficulty)
    wx.showModal({
      title: plan.name || '未命名计划',
      content: `目标: ${goalLabel}\n难度: ${diffLabel}\n时长: ${durationText}\n动作数: ${plan.exercises.length}\n\n${plan.description || ''}`,
      showCancel: false,
      confirmText: '确定'
    })
  }
})
