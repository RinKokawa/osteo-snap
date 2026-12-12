# Osteo Snap · 骨骼拼装

在洞穴里拼出哥布林和巨魔，唤醒它们，收集怪物图鉴。也可以从顶部切换到人体骨架。按住骨件缩略图的一端或中段，把抓住的部位移向骨架上相应的轮廓。靠近时骨件在手中逐渐转正，松手落位，移开则解除吸附。

| 关卡 | 可拼件数 | 拼装内容 |
| --- | ---: | --- |
| 洞穴哥布林 | 15 | 从尖耳头骨、尖牙下颌和一整副笼形胸骨开始，装回细长的手臂和脚爪。 |
| 矿山巨魔 | 21 | 拼合左右胸肋和肩甲，把两根弯牙嵌入巨颚，找回一双石拳。 |
| 下肢 | 8 | 以骨盆为参照，拼装左右股骨、胫骨、腓骨和髌骨。 |
| 上半身 | 17 | 以三段脊柱为参照，拼装颅骨组、下颌骨、两侧肋骨组、胸骨、肩带、双臂和手骨组。 |
| 全身 | 30 | 骨盆固定，颈椎、胸椎、腰椎也成为可拼件，并加入两侧足骨组。 |

**件数按可拖动的单元计算。** 每手由 27 块手骨合为一个拼装单元，每侧肋骨也作为一组。各关进度独立，在同一页面内切换关卡会保留已归位的骨件。

怪物关以脊骨和骨盆为支架。遗骨匣每页最多显示 8 件，也可以按部位筛选。拼完后眼窝会亮起，图鉴解锁画像和故事。图鉴收集记录保存在当前浏览器中，禁用本地存储时仅在当前页面有效。

## 试玩

下载项目，用浏览器直接打开 `dist/index.html`。模型与渲染脚本均内嵌在文件里，离线也能使用。桌面支持鼠标拖拽和键盘操作，手机可拖动或先点选骨件、再点对应位置。观察细小关节时，可以使用位置提示和聚焦功能。

默认进入洞穴哥布林。地址末尾可加 `#goblin`、`#troll`、`#lower`、`#upper` 或 `#full` 直达相应关卡。

## 修改与构建

编辑 `src/` 下的文件，在项目根目录运行以下命令。只需 Python 3 标准库。

```sh
python build.py
```

- `src/app.js`、`src/interface.html` 管理关卡、托盘、操作提示和进度。
- `src/snap-fit.js` 在当前视角下比较骨件的投影轮廓和抓取位置，供两种渲染器共用。
- `src/engine.js` 管理 Three.js 场景、关节定位、对准预览与松手归位。
- `src/fallback.js` 在 WebGL 不可用时用 Canvas 渲染相同的解剖模型。
- `src/model/` 存放人体骨骼数据。`skulls.js` 存放原创怪物头骨、下颌和弯牙网格，`creatures.js` 按关节位置调整躯干和四肢的比例与姿态，并将网格组合为拼件。
- 使用 Node.js 运行 `node --test tests/*.test.cjs`，检查轮廓判定和两套怪物拼件的可达性。

## 第三方资源

BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International. 本项目选取解剖网格，按躯干、头颈和四肢分组，转换坐标与单位，简化部分网格并添加拼装定位点。幻想生物的躯干和四肢由这些网格重新塑形、调整姿态与分组而成。[原始数据](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html) · [数据库许可说明](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Three.js 使用 MIT 许可证。[许可证全文](src/vendor/THREE-LICENSE.txt)
