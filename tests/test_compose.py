"""docker-compose.yml：端口只绑本机；web 不能把源码挂到 /app 上。
跑：python3 -m unittest discover -s tests"""
import pathlib
import re
import unittest

TEXT = (pathlib.Path(__file__).resolve().parents[1] / "docker-compose.yml").read_text()


class ComposeTest(unittest.TestCase):
    def test_ports_bound_to_loopback(self):
        ports = re.findall(r'^\s*- "([\d.:]+:\d+)"', TEXT, re.M)
        self.assertTrue(ports)
        for p in ports:
            self.assertTrue(p.startswith("127.0.0.1:"), p)

    def test_web_keeps_built_app(self):
        # 镜像里跑的是构建好的 standalone server.js，挂载会把它盖掉
        self.assertNotRegex(TEXT, r"\./apps/web:/app")


if __name__ == "__main__":
    unittest.main()
