# NAT LXC Panel

NAT LXC Panel 是一个用于销售和管理 NAT VPS / LXC 实例的轻量面板。面板负责用户、订单、商品、支付、母鸡调度和实例状态管理；母鸡 Agent 负责 Incus/LXC 容器创建、SSH 初始化、nftables NAT 转发和流量统计。

## 主要功能

- 管理后台：母鸡管理、实例管理、端口转发、商品管理、订单管理、用户管理、操作日志。
- 用户前台：邮箱注册登录、购买实例、余额支付、在线支付、续费、签到、实例端口映射。
- 母鸡 Agent：Incus/LXC 容器创建、SSH 端口转发、默认端口映射、额外端口预留、流量统计。
- 商品系统：实例套餐、加端口商品、加流量商品。
- 到期处理：定时扫描过期实例，过期后改为暂停状态并通知母鸡停网。
- 积分系统：签到赠送积分，余额保留给充值和消费。

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 初始化配置

```bash
npm run init-config
```

首次启动也会自动生成 `data/config.json`。请修改数据库、站点地址、支付接口、邮箱配置等信息。

### 3. 启动面板

```bash
npm run panel
```

默认后台地址：

```text
http://服务器IP:8080/admin.html
```

默认管理员账号在 `data/config.json` 中生成。上线后请立即修改管理员密码。

### 4. 安装母鸡 Agent

进入后台 `安装命令` 页面，生成安装命令，到母鸡 root shell 执行。安装完成后，在后台 `物理机管理` 添加该母鸡的公网 IP、Agent 地址、Agent Token、NAT 网段和端口池。

## 文档

- `docs/OPERATIONS.md`：部署、运维、数据库、安全建议。
- `docs/FEATURES.md`：功能详情、后台使用、用户流程、商品配置教程。

## 安全提醒

- 不要上传 `data/config.json`。
- 面板建议放在 HTTPS 反代后面。
- 数据库端口只允许面板服务器访问。
- 母鸡 Agent 端口只允许面板服务器访问。
- 每台母鸡使用独立 Agent Token。
