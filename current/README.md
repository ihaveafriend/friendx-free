# Friend Free

每日 AI 羊毛核验站。静态前端、本地 JSON 与独立 Python 服务。所有时间字段均使用北京时间 UTC+8。仅在线复核及导入需要第三方依赖。图标来自 Simple Icons（cdn.simpleicons.org，Azure 和 OpenAI 使用 simple-icons v11，CC0），商标归各自所有者。

## 运行与验收

在 Linux 项目根目录使用 Python 3.10+。运行时仅使用标准库。

```sh
python3 scripts/manage.py build
python3 -B -m unittest discover -s tests -v
python3 scripts/serve.py
```

访问 http://127.0.0.1:3940/ 。浏览器需支持 JavaScript。验收操作见 TEST.md。dist 为构建产物，请在干净的新目录构建。服务仅提供 dist 内容。

## 编辑和核实

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python scripts/manage.py collect
.venv/bin/python scripts/manage.py check
```

- collect 从 scripts/collection.json 读取博主和关键词，输出逐行 JSON 查询任务，可由定时器调用后交给采集器。当前只生成任务，尚未连接 X。核实人员逐条打开官方定价及条款页，记录用途、额度、风险、来源与核验时间。缺原帖用官方来源，original_claim 留 null。source_url 可指向补充条款。
- 以 data/offers.json 为模板，输入为完整条目组成的 JSON 数组。按 id 在 scripts/domains.json 明确登记审核过的官方主机，图标可放到 public/icons/ 下，文件名为 id.svg。category 需匹配脚本分类。need_card 仅允许 true、false、null，null 表示待核实。auto_renew 填文字。核心说法未核实用 unverified，保留可核实的官方背景资料。值需要明确绑卡、账号、地区和费用信息。无可靠官方页面则保留在采集队列。
- evidence 填英文官方页面中可连续匹配的原文片段（空白归一化）。check 调用 check_official 检查官方 HTTPS 域名、200 状态、文档类型及片段。重定向、页面改版或证据变化会中止，需人工重审。片段匹配只监测局部变化，金额、适用范围和期限需人工复核。verified_at_bj 为人工核验时间，official_url_checked_at 为链接检查时间。
- 时间精确到分钟 YYYY-MM-DD HH:MM，日期 YYYY-MM-DD。deadline_bj 为首个失效时刻，无明确截止用 null，个人试用周期写入用途。到点自动标 expired，构建和导入时重算，打开的页面每分钟刷新状态。无截止且官方已下架可手动标 expired。
- 变更文件示例为 /tmp/reviewed.json。import 按 id 合并，整批检查通过后原子替换，省略输入路径可刷新现有链接检查时间和过期标记。重新构建生效。

```sh
.venv/bin/python scripts/manage.py import /tmp/reviewed.json
python3 scripts/manage.py build
```

## 独立部署（供 Dot 在 VPS 执行）

1. 先从部署机检查 free.friendx.top 的 A 记录与 friendx.top 的 A 记录是否一致，核对 AAAA、现有站点基线、证书 SAN 与 3940 端口。缺 DNS 先报 CTO，由 Dot 协调 Porkbun 记录。若端口占用，选邻近空闲端口并同步修改 scripts/serve.py、反代及验收命令。用 nginx -T 确认 conf.d 已加载且无重名虚拟主机。优先使用现有覆盖该子域的证书，必要时按现有体系单独签发。将模板两行证书路径换为实际路径。
2. 核对压缩包 SHA256。以下为首次安装示例，以管理员身份在包所在目录执行。若目录、服务或配置已存在，先停止操作核对归属。解压后路径需可供 systemd 动态用户读取。

```sh
set -eu
umask 022
install -d -m 755 /opt/friend-free
mkdir /opt/friend-free/current
tar -xzf friend-free.tar.gz --strip-components=1 -C /opt/friend-free/current
cd /opt/friend-free/current
python3 scripts/manage.py build
python3 -B -m unittest discover -s tests
test ! -e /etc/systemd/system/friend-free.service
install -m 644 deploy/friend-free.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now friend-free.service
curl -fsS --retry 4 --retry-connrefused http://127.0.0.1:3940/offers.json >/dev/null
```

3. 确认证书路径已替换后新增独立配置。若语法检查失败，仅撤下本次新增的文件并排查。已有站点配置不得改写。

```sh
set -eu
conf=/etc/nginx/conf.d/free.friendx.top.conf
test ! -e "$conf"
test ! -L "$conf"
install -m 644 deploy/free.friendx.top.conf "$conf"
if nginx -t; then
    systemctl reload nginx
else
    mv "$conf" "$conf.disabled"
    exit 1
fi
curl -I http://free.friendx.top/
curl -fsSI https://free.friendx.top/
curl -fsS https://free.friendx.top/offers.json >/dev/null
```

4. 验证 HTTP 301、证书链、页面、筛选与 390px。按基线逐个回归 friendx.top、www、chat、day1、drive、skill、voice 和 richlife.top 各站点。回滚时仅撤下新增配置，nginx -t 成功后 reload，再停用 friend-free.service。
