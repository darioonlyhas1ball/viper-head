# Viper 头部参考模型

可以旋转、可以调表情的 3D 头部参考模型，在线看：<https://darioonlyhas1ball.github.io/viper-head/>

## Blender 工程

[`blender/ViperHead-Reference.blend`](blender/ViperHead-Reference.blend)（18 MB，用 Blender 5.3 制作）

- 贴图、灯光，以及正面、斜面、侧面三个相机都在文件里，打开就能用
- 选中 `Head`，在“形态键”里拖滑块：露齿笑、闭唇微笑、张口、闭左眼、闭右眼。全部归零就是中性脸
- 详细说明在文件内的文本 `READ_ME` 里

只用来看比例和转折，不是游戏里使用的网格：点序、UV 和拓扑都不同，也没有骨骼和蒙皮权重。

## 来源

- 头部基础网格来自 MakeHuman（CC0）
- 网页使用 three.js 和 meshoptimizer（MIT，许可证在 `vendor/` 里）
