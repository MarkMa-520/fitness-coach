// utils/constants.js - 常量定义

// 难度等级
const DIFFICULTY = {
  EASY: { label: '入门', value: 1, color: '#27ae60' },
  MEDIUM: { label: '进阶', value: 2, color: '#f39c12' },
  HARD: { label: '挑战', value: 3, color: '#e74c3c' }
}

// 训练目标
const GOALS = {
  STRENGTH: { label: '增肌力量', value: 'strength' },
  ENDURANCE: { label: '耐力心肺', value: 'endurance' },
  FLEXIBILITY: { label: '柔韧拉伸', value: 'flexibility' },
  WEIGHT_LOSS: { label: '减脂塑形', value: 'weight_loss' },
  REHAB: { label: '康复训练', value: 'rehab' }
}

// 肌群分类
const MUSCLE_GROUPS = {
  CHEST: '胸部',
  BACK: '背部',
  SHOULDERS: '肩部',
  ARMS: '手臂',
  LEGS: '腿部',
  CORE: '核心',
  GLUTES: '臀部',
  FULL_BODY: '全身'
}

// 性别
const GENDER = {
  MALE: 1,
  FEMALE: 2
}

// 角色类型
const ROLES = {
  COACH: 'coach',
  MEMBER: 'member'
}

// 计划状态
const PLAN_STATUS = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  COMPLETED: 'completed',
  ARCHIVED: 'archived'
}

// 训练日志状态
const LOG_STATUS = {
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  SKIPPED: 'skipped'
}

// 页面路由
const ROUTES = {
  INDEX: '/pages/index/index',
  EXERCISE: '/pages/exercise/exercise',
  PLAN: '/pages/plan/plan',
  PROFILE: '/pages/profile/profile',
  COACH: '/pages/coach/coach',
  PLAN_EDIT: '/pages/plan-edit/plan-edit',
  EXERCISE_PICKER: '/pages/exercise-picker/exercise-picker'
}

// 默认训练计划模板
const PLAN_TEMPLATES = [
  {
    name: '新手全身训练',
    goal: 'weight_loss',
    difficulty: 1,
    duration: 45,
    exercises: []
  },
  {
    name: '胸肩臂强化',
    goal: 'strength',
    difficulty: 2,
    duration: 60,
    exercises: []
  },
  {
    name: '核心稳定性训练',
    goal: 'flexibility',
    difficulty: 1,
    duration: 30,
    exercises: []
  }
]

// 意见反馈 · 直接联系我（填好微信号 / 手机号后，反馈页会自动出现对应按钮）
const SUPPORT_CONTACT = {
  wechatId: 'dave_ma',
  phone: '18650100917',
  note: '平时带课较忙，看到会尽快回复'
}

// 存储键名
const STORAGE_KEYS = {
  TOKEN: 'token',
  USER_INFO: 'userInfo',
  OPENID: 'openid',
  ROLE: 'role'
}

module.exports = {
  DIFFICULTY,
  GOALS,
  MUSCLE_GROUPS,
  GENDER,
  ROLES,
  PLAN_STATUS,
  LOG_STATUS,
  ROUTES,
  PLAN_TEMPLATES,
  SUPPORT_CONTACT,
  STORAGE_KEYS
}
