# Spark Active Companion Demo

这是一个面向竞赛演示的主动陪伴 Demo，不是通用产品。系统通过确定性策略把模型分析、用户澄清、动作授权和执行严格分离。

## 当前能力

| 能力 | 状态 |
| --- | --- |
| Step3-VL | 可通过 SSH 回环隧道调用 DGX Spark 上的真实模型；输出必须通过严格 JSON Schema |
| StepAudio | 健康接口可达；ASR 缺少明确的共享合成音频时使用文字降级；TTS 当前保持 `TEXT_ONLY` |
| 感知 | 摄像头不可用时使用明确标记的 `STATIC_SYNTHETIC` 降级输入 |
| 天气 | 通过唯一 INTERNET egress 调用 Open-Meteo，失败时按缓存、固定 Demo 数据降级 |
| 音乐 | 用户独立授权后使用本机 LOCAL 播放器，可能实际发出声音 |
| AC | 始终是 Mock，不控制物理空调，结果标记 `physical_action_performed=false` |
| 记忆 | SQLite 只保存显式确认的 Demo 偏好、精简动作和脱敏审计 |
| 恢复 | 重启后协调 Action 状态，但不会自动执行待处理动作 |

Step3 只提供状态假设、推荐和澄清候选，不能授权或执行动作。音乐与 AC 使用不同的 `action_id`，必须分别授权。

## 环境要求

- Windows PowerShell
- Python 3.11
- Node.js 与 npm
- 已在本机配置、可免交互使用的 DGX Spark SSH 主机别名

不要把真实 SSH 主机、IP、密码、私钥或令牌写入仓库。

## 首次安装

在仓库根目录执行：

```powershell
cd D:\Workshop\Spark

python -m pip install -r requirements.txt

cd console
npm ci
npm run build
cd ..
```

以后前端依赖未变化时无需重复执行 `npm ci`。

## 连接 DGX Spark 模型

模型服务仅位于 DGX Spark 的 Docker 私有网络中。下面的命令动态读取容器私网目标，并建立只绑定本机回环地址的临时 SSH 隧道；不会开放公网端口，也不会修改或重启模型容器。

先在当前 PowerShell 会话设置本机已有的 SSH 别名：

```powershell
$SparkSshAlias = "your-existing-dgx-ssh-alias"
```

确认 SSH 和模型容器状态：

```powershell
ssh -o BatchMode=yes $SparkSshAlias `
    "docker ps --format '{{.Names}}|{{.Status}}|{{.Networks}}' | grep -E 'stepaudio|step3'"
```

如果以下两个端口已经连通，不要重复建立隧道：

```powershell
Test-NetConnection 127.0.0.1 -Port 18010
Test-NetConnection 127.0.0.1 -Port 18000
```

需要建立隧道时执行：

```powershell
$StepAudioContainer = (
    ssh -o BatchMode=yes $SparkSshAlias `
        "docker ps --filter name=companion-stepaudio --format '{{.Names}}' | head -n 1"
).Trim()

$Step3Container = (
    ssh -o BatchMode=yes $SparkSshAlias `
        "docker ps --filter name=companion-step3-vl --format '{{.Names}}' | head -n 1"
).Trim()

if (-not $StepAudioContainer -or -not $Step3Container) {
    throw "DGX model container discovery failed"
}

$StepAudioTarget = (
    ssh -o BatchMode=yes $SparkSshAlias `
        "docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' $StepAudioContainer"
).Trim()

$Step3Target = (
    ssh -o BatchMode=yes $SparkSshAlias `
        "docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' $Step3Container"
).Trim()

$SparkTunnel = Start-Process ssh.exe `
    -ArgumentList @(
        "-N",
        "-o", "BatchMode=yes",
        "-o", "ExitOnForwardFailure=yes",
        "-o", "ServerAliveInterval=30",
        "-L", "127.0.0.1:18010:${StepAudioTarget}:8010",
        "-L", "127.0.0.1:18000:${Step3Target}:8000",
        $SparkSshAlias
    ) `
    -WindowStyle Hidden `
    -PassThru

$SparkTunnel.Id
```

验证两个回环端口：

```powershell
Test-NetConnection 127.0.0.1 -Port 18010
Test-NetConnection 127.0.0.1 -Port 18000
```

两个结果的 `TcpTestSucceeded` 都应为 `True`。

## 启动后端和控制台

在新的 PowerShell 窗口中执行：

```powershell
cd D:\Workshop\Spark

$env:SPARK_STEPAUDIO_URL = "http://127.0.0.1:18010"
$env:SPARK_STEP3_URL = "http://127.0.0.1:18000"

python -m uvicorn backend.app.api:app `
    --host 127.0.0.1 `
    --port 8000
```

不要设置 `SPARK_STEPAUDIO_FILENAME`，除非已经确认 StepAudio 容器中存在获准使用的合成测试音频。禁止使用真实用户音频。

浏览器打开：

```text
http://127.0.0.1:8000/console/
```

健康检查：

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health

Invoke-RestMethod http://127.0.0.1:8000/v1/live/health |
    ConvertTo-Json -Depth 6
```

DGX 隧道正常时，LIVE 健康信息应显示 `STEP3 / READY` 和 `STEPAUDIO / READY`。这只表示服务可达；ASR/TTS 是否完成仍以对应请求的真实结果为准。

## 最短路径：根据文本分析用户状态

完成 DGX 隧道和后端启动后，打开 `http://127.0.0.1:8000/console/`，在页面顶部的“实验性文本状态分析”区域输入 1–500 个字符的中文或英文短文本，然后点击“分析状态”。确认候选后点击“使用此结果进入交互与判断”，页面会创建一个文本分析 Session 并滚动到判断区；必须再次使用固定选项澄清，之后才会产生两个独立、待授权的 Action。

也可以直接调用接口：

```powershell
$Body = @{ text = "今天项目终于完成了，我特别开心。" } |
    ConvertTo-Json

$Analysis = Invoke-RestMethod `
    -Method POST `
    -Uri http://127.0.0.1:8000/v1/analysis/text `
    -ContentType "application/json" `
    -Body $Body

$Session = Invoke-RestMethod `
    -Method POST `
    -Uri "http://127.0.0.1:8000/v1/analysis/text/$($Analysis.analysis_id)/sessions" `
    -ContentType "application/json" `
    -Body "{}"

$Session | ConvertTo-Json -Depth 8
```

接口返回一个主要候选和最多五个候选，类别限定为：身体疲劳、情绪低落、开心、压力、焦虑、孤独、愤怒、平静和其他。`confidence` 是模型自报且未校准的数值，不能当作真实概率或诊断依据。

这条链路有以下明确边界：

- 实验性结果，不构成心理或医疗判断，也不承诺分类准确率；
- 初次分析不创建 Session、记忆、审计或 Action；原始输入不写入 SQLite，后端只将结构化候选在内存保留最多 5 分钟；
- `analysis_id` 只能使用一次；继续后会创建文本分析 Session，但仍强制用户澄清；
- 澄清只创建两个独立的待授权 Action，不会把模型结果当作授权，也不会自动执行；
- 模型不可用或输出不满足严格 Schema 时返回 HTTP `503`，不使用规则结果冒充模型输出。

## 演示流程

### 真实 Step3 / 安全降级链

1. 点击“启动真实 / 降级链”。
2. 摄像头不可用时，控制台显示 `STATIC_SYNTHETIC`，不得称为真实摄像头输入。
3. ASR 不可用时，使用控制台提供的固定文字输入。
4. 后端调用 DGX Spark 上的真实 Step3-VL，并再次执行严格 Schema 校验。
5. 根据确定性 Policy 的结果完成澄清。
6. 分别处理音乐和 AC 的独立授权。
7. 批准音乐后，本机播放器可能发出声音；播放启动不代表有人确认听到完整音频。
8. AC 授权只产生清晰标记的 Mock 结果，不发生物理动作。
9. 检查天气来源、Privacy Guard、实际 outbound payload 和审计时间线。
10. 完成后点击“重置当前 Demo”。

### 纯 Mock 演示

DGX 或公网不可用时，可以点击“模拟人物回家”运行稳定的纯 Mock 场景：

1. 选择澄清答案；
2. 分别授权或拒绝音乐和 AC；
3. 检查 Action ID、状态迁移和审计事件；
4. 确认最终状态。

纯 Mock 模式不会调用 DGX 模型，不播放真实音乐，也不控制物理设备。

## 记忆和数据

控制台“环境与记忆”区域可以确认或删除固定 Demo 偏好。默认数据库为：

```text
data/demo.sqlite3
```

数据库不保存原始音频、原始视频、完整 ASR 文本或 Step3 推荐理由。不要把运行时数据库加入 Git。

## 停止

在运行 Uvicorn 的终端按 `Ctrl+C`。

如果 `$SparkTunnel` 仍存在于创建隧道的 PowerShell 会话中，可以只停止本次隧道：

```powershell
Stop-Process -Id $SparkTunnel.Id
```

不要批量停止 SSH、StepAudio、Step3 或其他共享模型进程。

## 测试

Python 全套测试：

```powershell
python -m unittest discover -s tests
```

当前实际结果为 `150/150` 通过。

前端测试和生产构建：

```powershell
npm --prefix console run test:run
npm --prefix console run build
```

完整 Phase 5 验收：

```powershell
$env:SPARK_STEPAUDIO_URL = "http://127.0.0.1:18010"
$env:SPARK_STEP3_URL = "http://127.0.0.1:18000"

python -m scripts.phase5_acceptance --samples 20
```

完整验收会实际调用模型和公网、运行每接口至少 20 次，并启动本机音乐设备，可能发出声音且需要数分钟。报告写入：

- `reports/phase5/results.json`
- `reports/phase5/REPORT.md`

只有本次实际执行至少 20 次的接口才可以报告 P95。

## 常见问题

- `/console/` 返回 `CONSOLE_NOT_BUILT`：执行 `npm --prefix console run build`。
- Step3 显示 `MODEL_UNAVAILABLE`：检查 18000 端口、SSH 隧道和 `SPARK_STEP3_URL`。
- StepAudio 显示 `MODEL_UNAVAILABLE`：检查 18010 端口和 `SPARK_STEPAUDIO_URL`。
- TTS 显示 `TEXT_ONLY`：当前属于预期安全降级，不得声称语音播放成功。
- 摄像头显示 `STATIC_SYNTHETIC`：这是合成输入，不是真实摄像头画面。
- AC 显示“模拟执行成功”：它始终是 Mock，未执行物理动作。
- 天气来源为 `CACHE` 或 `FIXED_DEMO`：不得称为真实天气 API 成功。

## 更多文档

- [控制台说明](console/README.md)
- [Step3 与 StepAudio 适配](docs/PHASE_3_ADAPTERS.md)
- [网络边界](docs/NETWORK_BOUNDARIES.md)
- [天气与动作边界](docs/PHASE_4_NETWORK_ACTIONS.md)
- [Phase 5 验收方法](docs/PHASE_5_TESTING.md)
