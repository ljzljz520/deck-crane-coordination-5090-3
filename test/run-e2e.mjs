// 启动静态服务并运行 e2e 测试（自动处理无头浏览器依赖库路径）。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const LIBS = '/tmp/playwright-libs/usr/lib/aarch64-linux-gnu:/tmp/playwright-libs/lib/aarch64-linux-gnu';
const env = { ...process.env };
if (existsSync('/tmp/playwright-libs') && !env.LD_LIBRARY_PATH) env.LD_LIBRARY_PATH = LIBS;

const server = spawnSync('pkill', ['-f', 'http-server public'], { stdio: 'ignore' });
const srv = spawn('npx', ['http-server', 'public', '-p', '4173', '-c-1'], { stdio: 'ignore', env });
await new Promise(r => setTimeout(r, 1200));

const run = spawn('node', [process.argv[2] || 'test/e2e.test.mjs'], { stdio: 'inherit', env });
run.on('exit', code => { srv.kill(); process.exit(code); });
