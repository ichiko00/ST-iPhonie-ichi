// Guide content for the MyPhone apps available on this branch.
export const GUIDE_TABS = [
  {id:'start', label:'起步'}, {id:'apps', label:'图鉴'},
  {id:'tips', label:'手势'}, {id:'faq', label:'排障'},
];

export const QUICK_PATHS = [
  {
    badge:'微信聊天', icon:'chat', title:'让角色给你发微信',
    summary:'先打开酒馆聊天，再打开 MyPhone 的聊天 App。',
    steps:['用右上角「＋」开启私聊或群聊。', '点加号旁的齿轮，选择文字模型渠道。', '好友申请在「新的朋友」手动刷新，群成员在各自的群管理里刷新。'],
    actions:[{label:'打开聊天', app:'chat'}, {label:'配置文字模型', app:'engines'}],
    keywords:'好友 群聊 API 模型 正文',
  },
  {
    badge:'角色配音', icon:'wave', title:'让每个角色用自己的声音说话',
    summary:'角色音色在「角色」里选，配音接口在「引擎」里配。',
    steps:['选择语音引擎并保存密钥。', '为角色选择音色，回正文点台词旁的声波。', '想连旁白一起听，可在设置里开启「整篇朗读」。'],
    actions:[{label:'打开引擎', app:'engines'}, {label:'打开角色', app:'roles'}],
    keywords:'配音 朗读 正文 旁白 Fish TTS',
  },
  {
    badge:'书架与剧场', icon:'book', title:'把文字书演成小剧场',
    summary:'从桌面第三页打开「书架」。',
    steps:['导入 EPUB 或 TXT 文字书。', '在阅读底栏点「剧场」。', '点顶栏打开导演台，调整场景、天气和节奏。'],
    actions:[{label:'打开书架', app:'bookshelf'}],
    keywords:'小说 小说演出 阅读 导演台',
  },
];

export const APP_CATALOG = [
  {group:'聊天与配音', items:[
    {app:'chat', name:'聊天', tagline:'私聊、群聊与朋友圈', how:'和角色发消息、听语音，或在群管理邀请和移除成员。', tip:'点击对方头像看心声，双击拍一拍。'},
    {app:'listen', name:'听取', tagline:'浏览和播放正文台词', how:'可在这里切换楼层并重听。'},
    {app:'engines', name:'引擎', tagline:'管理语音、生图和文字模型渠道', how:'配置文字模型后，可点「存为预设」保存一套独立渠道。'},
  ]},
  {group:'阅读、绘图与游戏', items:[
    {app:'bookshelf', name:'书架', tagline:'导入小说、漫画和 ZIP', how:'支持书签、划线、角色共读与文字剧场。'},
    {app:'picbook', name:'绘本', tagline:'绘本与睡前故事', how:'选择角色讲述、设置定时关闭，或从书架选一段来听。'},
    {app:'draw', name:'绘图', tagline:'生成图片和调整画风', how:'支持 NovelAI、GPT 生图和 ComfyUI。'},
    {app:'games', name:'小游戏', tagline:'星轨矿车、解压百宝箱与星尘弹珠台', how:'三款游戏均可离线玩。'},
  ]},
];

export const GESTURE_TIPS = [
  {icon:'play', title:'文字剧场翻页', body:'左右滑切句，长按可加速。点顶栏标题打开导演台。', tag:'书架'},
  {icon:'chat', title:'聊天头像', body:'单击对方头像看这轮心声，双击发送拍一拍。', tag:'微信'},
  {icon:'hand', title:'打开控制中心', body:'从状态栏向下拉出控制中心，可调整播放音量。', tag:'桌面'},
];

export const FAQ_ITEMS = [
  {q:'正文没出现播放按钮？', a:'检查「设置 → 正文语音」是否开启，然后看角色是否已有音色。', actions:[{label:'打开角色', app:'roles'},{label:'去自检', selfCheck:true}], keywords:'台词 声波 朗读'},
  {q:'微信怎么选独立的文字模型？', a:'在微信首页点齿轮。可以选已保存的渠道，也可以直接选酒馆主 API。', actions:[{label:'打开聊天', app:'chat'}], keywords:'接口 预设 豆包 DeepSeek'},
  {q:'正文提到了进群，手机里怎么同步？', a:'进到对应群的「群管理」，点「刷新群成员」。只检查该群，点击时才会调用文字模型。', actions:[{label:'打开聊天', app:'chat'}], keywords:'群成员 手动 退群'},
  {q:'怎么把资料带到另一台设备？', a:'可以使用「保存到酒馆」或导出备份。单独备份时如需带密钥，勾选密钥并设置密码。', keywords:'同步 迁移 密钥 存档'},
];
