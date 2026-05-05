# NAT LXC Panel 运营部署说明

## 架构

```text
服务器1：运营后台 Panel
- Node.js 服务
- MySQL 业务数据
- 管理员登录
- 母鸡调度
- 小鸡/端口/流量管理

服务器2..N：母鸡 Node
- nat-lxc-agent
- Incus/LXC
- nftables NAT
```

## 数据库初始化

支持 MySQL 和 PostgreSQL，二选一。

### MySQL

```sql
CREATE DATABASE nat_panel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'nat_panel'@'%' IDENTIFIED BY 'change-this-password';
GRANT ALL PRIVILEGES ON nat_panel.* TO 'nat_panel'@'%';
FLUSH PRIVILEGES;
```

只允许服务器1访问远程 MySQL 的 3306 端口。

`data/config.json`：

```json
{
  "database": {
    "driver": "mysql",
    "host": "MySQL地址",
    "port": 3306,
    "user": "nat_panel",
    "password": "change-this-password",
    "database": "nat_panel",
    "connectionLimit": 10
  }
}
```

### PostgreSQL

```sql
CREATE DATABASE nat_panel;
CREATE USER nat_panel WITH PASSWORD 'change-this-password';
GRANT ALL PRIVILEGES ON DATABASE nat_panel TO nat_panel;
\c nat_panel
GRANT ALL ON SCHEMA public TO nat_panel;
```

只允许服务器1访问远程 PostgreSQL 的 5432 端口。

`data/config.json`：

```json
{
  "database": {
    "driver": "postgresql",
    "host": "PostgreSQL地址",
    "port": 5432,
    "user": "nat_panel",
    "password": "change-this-password",
    "database": "nat_panel",
    "connectionLimit": 10
  }
}
```

## 服务器1安装

```bash
apt update
apt install -y nodejs npm
cd /opt/xiaoji
npm install
npm run panel
nano data/config.json
```

首次启动会自动生成 `data/config.json`，默认后台账号是 `admin / admin123`。把 `data/config.json` 里的数据库地址、账号、密码改成真实值后重启面板。登录后在 `系统设置` 修改管理员密码。

启动测试：

```bash
npm run panel
```

## systemd 常驻

```bash
cp deploy/nat-lxc-panel.service /etc/systemd/system/nat-lxc-panel.service
systemctl daemon-reload
systemctl enable --now nat-lxc-panel
systemctl status nat-lxc-panel
```

日志：

```bash
journalctl -u nat-lxc-panel -f
```

## 母鸡安装

进入后台 `安装命令` 页面，生成一键安装命令，到母鸡 root shell 执行。

每台母鸡都有独立 `Agent Token`，添加母鸡时必须填写对应 token。

## 安全建议

- 后台必须放在 HTTPS 后面，例如 Caddy/Nginx 反代。
- 数据库只允许服务器1 IP 访问。
- 母鸡 agent 端口只允许服务器1 IP 访问。
- 每台母鸡使用独立 token。
- `data/config.json` 权限建议设置为 `600`。
- 定期备份 MySQL。

## 备份

```bash
mysqldump -h MYSQL_HOST -u nat_panel -p nat_panel > nat_panel_$(date +%F).sql
```

PostgreSQL：

```bash
pg_dump -h PG_HOST -U nat_panel nat_panel > nat_panel_$(date +%F).sql
```

## 重要表

```text
admins
sessions
nodes
instances
port_mappings
operation_logs
```

## 已实现能力

- 管理员登录与在线改密码
- 远程 MySQL 存储
- 母鸡添加和独立 token
- 母鸡资源自动刷新
- 母鸡在线/离线状态
- 小鸡创建/删除
- 自动安装 SSH
- SSH NAT 端口
- 多端口转发
- 创建时端口额度和初始端口转发
- 月流量统计字段
- 带宽限制字段
- 操作日志

## 后续建议

- 增加真正异步 worker 消费 `tasks` 表。
- 增加用户前台、套餐、订单、支付。
- 加密存储 `agent_token` 和小鸡 root 密码。
- 增加管理员角色权限。
