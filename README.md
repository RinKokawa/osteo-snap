# 骨骼拼装

一个可以离线游玩的网页 Demo，用人体解剖模型练习下肢骨骼的位置和朝向。骨盆固定，玩家可以拼装左右股骨、胫骨、腓骨和髌骨，共八块。

## 试玩

下载项目后，用浏览器打开 `dist/index.html`。把骨件从托盘拖向对应关节，靠近时骨件会逐渐转正。松手完成归位，移开可取消吸附。手机上可以先点选骨件，再点对应的关节。页面右上角的操作说明中有键盘操作方法。

## 修改与构建

编辑 `src/` 下的文件，在仓库根目录运行以下命令，重新生成包含脚本和模型的单文件网页。构建只使用 Python 3 标准库。

```sh
python build.py
```

- `src/engine.js` 控制三维场景、拖动、对准和归位。
- `src/fallback.js` 为无法使用 WebGL 的设备提供 Canvas 渲染。
- `src/app.js` 与 `src/interface.html` 包含界面、操作提示和骨件信息。
- `src/model/model.js` 包含模型网格、解剖方位和拼装定位点。

## 第三方资源

BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International. 本项目选取骨盆与双侧下肢骨，组合骨盆部件，转换坐标和单位，并添加拼装定位点。[数据来源](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html) · [许可说明](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Three.js 使用 MIT 许可证。[许可证全文](src/vendor/THREE-LICENSE.txt)
