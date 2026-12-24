// cloudfunctions/seedExercises/index.js - 初始化动作库种子数据
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const exercises = [
  // ======== 胸部 ========
  {
    name: '标准俯卧撑',
    difficulty: 1,
    muscleGroupKey: 'CHEST',
    muscleGroup: '胸部',
    equipment: '自重',
    description: '双手与肩同宽，身体保持一条直线，下降至胸部接近地面后推起。',
    tips: ['保持核心收紧', '不要塌腰', '下降速度可控'],
    muscles: ['胸大肌', '三角肌前束', '肱三头肌'],
    sets: 4, reps: 12, rest: 60
  },
  {
    name: '宽距俯卧撑',
    difficulty: 2,
    muscleGroupKey: 'CHEST',
    muscleGroup: '胸部',
    equipment: '自重',
    description: '双手距离宽于肩1.5倍，重点刺激胸大肌外侧。',
    tips: ['手肘外展约45度', '下降至大臂与地面平行'],
    muscles: ['胸大肌', '三角肌前束'],
    sets: 4, reps: 10, rest: 60
  },
  {
    name: '钻石俯卧撑',
    difficulty: 3,
    muscleGroupKey: 'CHEST',
    muscleGroup: '胸部',
    equipment: '自重',
    description: '双手拇指食指相触成钻石形，强化胸肌内侧和肱三头肌。',
    tips: ['手肘贴近身体', '下降速度要慢'],
    muscles: ['胸大肌内侧', '肱三头肌'],
    sets: 3, reps: 8, rest: 75
  },
  {
    name: '哑铃卧推',
    difficulty: 2,
    muscleGroupKey: 'CHEST',
    muscleGroup: '胸部',
    equipment: '哑铃',
    description: '仰卧凳上，双手持哑铃推举，比杠铃更自由活动范围。',
    tips: ['肩胛骨收紧', '下放至胸部水平线', '推起时不要锁死肘关节'],
    muscles: ['胸大肌', '前锯肌', '肱三头肌'],
    sets: 4, reps: 10, rest: 90
  },

  // ======== 背部 ========
  {
    name: '引体向上',
    difficulty: 3,
    muscleGroupKey: 'BACK',
    muscleGroup: '背部',
    equipment: '单杠',
    description: '双手握杠，拉起身体至下巴过杠，是背部训练之王。',
    tips: ['肩胛骨先下沉后内收', '不要用惯性摆动', '下放要完全伸展'],
    muscles: ['背阔肌', '肱二头肌', '菱形肌'],
    sets: 4, reps: 8, rest: 90
  },
  {
    name: '俯身哑铃划船',
    difficulty: 2,
    muscleGroupKey: 'BACK',
    muscleGroup: '背部',
    equipment: '哑铃',
    description: '俯身45度，单手持哑铃向髋部拉起，锻炼背部厚度。',
    tips: ['保持背部平直', '手肘贴近身体', '顶峰收缩停顿1秒'],
    muscles: ['背阔肌', '菱形肌', '斜方肌中下束'],
    sets: 4, reps: 12, rest: 75
  },
  {
    name: '超人式',
    difficulty: 1,
    muscleGroupKey: 'BACK',
    muscleGroup: '背部',
    equipment: '自重',
    description: '俯卧地面，同时抬起手臂和双腿，锻炼下背部。',
    tips: ['不要过度仰头', '顶峰保持2秒', '动作要缓慢'],
    muscles: ['竖脊肌', '臀大肌'],
    sets: 3, reps: 15, rest: 45
  },

  // ======== 肩部 ========
  {
    name: '哑铃肩推',
    difficulty: 2,
    muscleGroupKey: 'SHOULDERS',
    muscleGroup: '肩部',
    equipment: '哑铃',
    description: '坐姿或站姿，双手持哑铃过头顶推起，发展肩部力量。',
    tips: ['核心收紧防止塌腰', '下放至肩部水平', '推起不要完全锁死'],
    muscles: ['三角肌前束', '三角肌中束', '肱三头肌'],
    sets: 4, reps: 10, rest: 75
  },
  {
    name: '侧平举',
    difficulty: 1,
    muscleGroupKey: 'SHOULDERS',
    muscleGroup: '肩部',
    equipment: '哑铃',
    description: '双手持哑铃向两侧平举至肩高，孤立刺激三角肌中束。',
    tips: ['手肘微屈', '不要耸肩', '小臂略低于大臂'],
    muscles: ['三角肌中束'],
    sets: 4, reps: 15, rest: 60
  },
  {
    name: '面拉',
    difficulty: 2,
    muscleGroupKey: 'SHOULDERS',
    muscleGroup: '肩部',
    equipment: '弹力带',
    description: '弹力带拉向面部，锻炼三角肌后束和肩袖肌群。',
    tips: ['外旋肩关节', '手肘保持高位', '顶峰收缩2秒'],
    muscles: ['三角肌后束', '肩袖肌群'],
    sets: 3, reps: 15, rest: 60
  },

  // ======== 手臂 ========
  {
    name: '哑铃弯举',
    difficulty: 1,
    muscleGroupKey: 'ARMS',
    muscleGroup: '手臂',
    equipment: '哑铃',
    description: '站姿双手持哑铃弯举，锻炼肱二头肌。',
    tips: ['大臂固定不动', '下放要慢', '顶峰收缩1秒'],
    muscles: ['肱二头肌', '肱肌'],
    sets: 4, reps: 12, rest: 60
  },
  {
    name: '臂屈伸',
    difficulty: 1,
    muscleGroupKey: 'ARMS',
    muscleGroup: '手臂',
    equipment: '自重',
    description: '双手撑于凳边，身体下沉后推起，锻炼肱三头肌。',
    tips: ['背部贴近凳子', '下放至90度', '不要耸肩'],
    muscles: ['肱三头肌', '三角肌前束'],
    sets: 4, reps: 12, rest: 60
  },
  {
    name: '钻石俯卧撑（窄距）',
    difficulty: 2,
    muscleGroupKey: 'ARMS',
    muscleGroup: '手臂',
    equipment: '自重',
    description: '窄距俯卧撑变式，重点刺激肱三头肌。',
    tips: ['手肘贴近身体两侧', '身体保持一条线'],
    muscles: ['肱三头肌', '胸大肌内侧'],
    sets: 3, reps: 10, rest: 60
  },

  // ======== 腿部 ========
  {
    name: '深蹲',
    difficulty: 1,
    muscleGroupKey: 'LEGS',
    muscleGroup: '腿部',
    equipment: '自重',
    description: '双脚与肩同宽，下蹲至大腿与地面平行后站起。',
    tips: ['膝盖方向与脚尖一致', '臀部先向后坐', '背部保持平直'],
    muscles: ['股四头肌', '臀大肌', '核心肌群'],
    sets: 4, reps: 15, rest: 60
  },
  {
    name: '弓步蹲',
    difficulty: 2,
    muscleGroupKey: 'LEGS',
    muscleGroup: '腿部',
    equipment: '自重',
    description: '单腿向前迈步下蹲，前后腿均成90度后起身。',
    tips: ['前膝不超过脚尖', '后膝不触地', '躯干保持直立'],
    muscles: ['股四头肌', '臀大肌', '腘绳肌'],
    sets: 3, reps: 12, rest: 60
  },
  {
    name: '哑铃硬拉',
    difficulty: 2,
    muscleGroupKey: 'LEGS',
    muscleGroup: '腿部',
    equipment: '哑铃',
    description: '持哑铃俯身硬拉，锻炼大腿后侧和臀部。',
    tips: ['背部保持平直', '臀部向后推', '感受腘绳肌发力'],
    muscles: ['腘绳肌', '臀大肌', '竖脊肌'],
    sets: 4, reps: 12, rest: 75
  },
  {
    name: '提踵',
    difficulty: 1,
    muscleGroupKey: 'LEGS',
    muscleGroup: '腿部',
    equipment: '自重',
    description: '站立垫脚尖，锻炼小腿肌肉。',
    tips: ['缓慢下放', '顶峰保持1秒', '可单腿增加难度'],
    muscles: ['腓肠肌', '比目鱼肌'],
    sets: 4, reps: 20, rest: 45
  },

  // ======== 核心 ========
  {
    name: '平板支撑',
    difficulty: 1,
    muscleGroupKey: 'CORE',
    muscleGroup: '核心',
    equipment: '自重',
    description: '前臂撑地，身体保持一条直线，静态维持核心稳定。',
    tips: ['不要塌腰', '不要撅臀', '呼吸均匀不要憋气'],
    muscles: ['腹横肌', '腹直肌', '竖脊肌'],
    sets: 3, reps: 1, duration: 60, rest: 45
  },
  {
    name: '卷腹',
    difficulty: 1,
    muscleGroupKey: 'CORE',
    muscleGroup: '核心',
    equipment: '自重',
    description: '仰卧屈膝，上半身卷起至肩胛骨离地。',
    tips: ['下腰贴地', '手轻触耳朵不要抱头', '卷起时呼气'],
    muscles: ['腹直肌上部'],
    sets: 4, reps: 20, rest: 45
  },
  {
    name: '俄罗斯转体',
    difficulty: 2,
    muscleGroupKey: 'CORE',
    muscleGroup: '核心',
    equipment: '自重',
    description: '坐姿身体后倾，左右转体，锻炼腹斜肌。',
    tips: ['双脚可离地增加难度', '转动要充分', '手持重物可增加强度'],
    muscles: ['腹内外斜肌', '腹直肌'],
    sets: 3, reps: 20, rest: 45
  },
  {
    name: '死虫式',
    difficulty: 1,
    muscleGroupKey: 'CORE',
    muscleGroup: '核心',
    equipment: '自重',
    description: '仰卧交替伸展对侧手脚，核心始终保持稳定。',
    tips: ['下腰贴地', '动作要慢', '手脚不同步伸展'],
    muscles: ['腹横肌', '腹直肌'],
    sets: 3, reps: 12, rest: 45
  },

  // ======== 臀部 ========
  {
    name: '臀桥',
    difficulty: 1,
    muscleGroupKey: 'GLUTES',
    muscleGroup: '臀部',
    equipment: '自重',
    description: '仰卧屈膝，臀部顶起至身体一条线，锻炼臀大肌。',
    tips: ['顶峰夹紧臀部', '不要过度挺腰', '膝盖方向与脚尖一致'],
    muscles: ['臀大肌', '腘绳肌'],
    sets: 4, reps: 15, rest: 45
  },
  {
    name: '单腿臀桥',
    difficulty: 2,
    muscleGroupKey: 'GLUTES',
    muscleGroup: '臀部',
    equipment: '自重',
    description: '臀桥变式，单腿撑地另一腿伸直，增加难度。',
    tips: ['骨盆不要倾斜', '顶峰保持1秒', '下放要慢'],
    muscles: ['臀大肌', '臀中肌'],
    sets: 3, reps: 12, rest: 60
  },

  // ======== 全身 ========
  {
    name: '波比跳',
    difficulty: 3,
    muscleGroupKey: 'FULL_BODY',
    muscleGroup: '全身',
    equipment: '自重',
    description: '深蹲+俯卧撑+跳跃的组合动作，高效全身训练。',
    tips: ['保持动作连贯', '俯卧撑要标准', '跳跃高度尽力'],
    muscles: ['全身肌群', '心肺系统'],
    sets: 4, reps: 10, rest: 90
  },
  {
    name: '登山跑',
    difficulty: 2,
    muscleGroupKey: 'FULL_BODY',
    muscleGroup: '全身',
    equipment: '自重',
    description: '俯卧撑姿势交替提膝，兼顾核心和心肺。',
    tips: ['臀部不要太高', '提膝速度要快', '保持呼吸节奏'],
    muscles: ['核心肌群', '股四头肌', '肩部稳定肌群'],
    sets: 4, reps: 30, rest: 45
  },
  {
    name: '开合跳',
    difficulty: 1,
    muscleGroupKey: 'FULL_BODY',
    muscleGroup: '全身',
    equipment: '自重',
    description: '手脚同时开合跳跃，经典热身和心肺动作。',
    tips: ['手在头顶击掌', '脚尖着地', '保持节奏'],
    muscles: ['全身肌群', '心肺系统'],
    sets: 4, reps: 30, duration: 30, rest: 30
  }
]

exports.main = async (event, context) => {
  try {
    const db = cloud.database()
    let added = 0
    let skipped = 0

    for (const exercise of exercises) {
      // 检查是否已存在同名动作
      const existing = await db.collection('exercises')
        .where({ name: exercise.name })
        .count()

      if (existing.total > 0) {
        skipped++
        continue
      }

      await db.collection('exercises').add({
        data: {
          ...exercise,
          createdAt: db.serverDate()
        }
      })
      added++
    }

    return {
      success: true,
      message: `导入完成！新增 ${added} 个动作，跳过 ${skipped} 个已存在`,
      added,
      skipped,
      total: exercises.length
    }
  } catch (err) {
    console.error('seedExercises 错误:', err)
    return {
      success: false,
      message: err.message
    }
  }
}
