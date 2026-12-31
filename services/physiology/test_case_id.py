"""case_id 不能指到 CASES_DIR 外面去。"""
import pytest

import case_loader


@pytest.mark.parametrize("bad", ["../secret", "sub/../../secret", "ABS", "", "..", "a\n"])
def test_case_id_cannot_escape_cases_dir(tmp_path, monkeypatch, bad):
    cases = tmp_path / "cases"
    (cases / "sub").mkdir(parents=True)
    (tmp_path / "secret.yaml").write_text("token: leaked\n")
    monkeypatch.setattr(case_loader, "CASES_DIR", cases)
    case_id = str(tmp_path / "secret") if bad == "ABS" else bad
    with pytest.raises(case_loader.CaseLoadError):
        case_loader.load_case(case_id)


def test_plain_case_id_still_loads(tmp_path, monkeypatch):
    (tmp_path / "adult-case_2.yaml").write_text("name: ok\n")
    monkeypatch.setattr(case_loader, "CASES_DIR", tmp_path)
    assert case_loader.load_case("adult-case_2") == {"name": "ok"}
