from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from io import BytesIO
import re

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

import backend.api as api
from backend import spreadsheet
from backend.auth import create_access_token
from backend.core.models import Account
from backend.storage import ScenarioStore


web = TestClient(api.app)
TODAY = datetime.now(timezone.utc).date()
SHEETS = ["Account", "Income", "Bills", "Moved bills", "Next 90 days"]


def _sign_in(email):
    user_id, key = api.store.create_user(email, "unused")
    return {"Authorization": f"Bearer {create_access_token(user_id, api.settings.auth_secret, key)}"}


@pytest.fixture
def owner(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "spreadsheet.sqlite")))
    return _sign_in("owner@example.com")


@pytest.fixture
def plan(owner):
    account_id = web.post("/api/v1/accounts", headers=owner, json={"starting_balance": "1234.56", "as_of": "2025-06-02"}).json()["id"]
    return f"/api/v1/accounts/{account_id}"


def _income(plan, headers, name="Pay", amount="1000.10", **extra):
    body = {"name": name, "amount": amount, "recurrence": {"kind": "MONTHLY", "anchor": "2025-06-05", "day_of_month": 5}, **extra}
    response = web.post(f"{plan}/incomes", headers=headers, json=body)
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _bill(plan, headers, name="Rent", amount="750.05", **extra):
    body = {"name": name, "amount": amount, "recurrence": {"kind": "MONTHLY", "anchor": "2025-06-10", "day_of_month": 10}, "flexibility": "WINDOW", "window_start": 8, "window_end": 12, **extra}
    response = web.post(f"{plan}/bills", headers=headers, json=body)
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _workbook(plan, headers):
    response = web.get(f"{plan}/export.xlsx", headers=headers)
    assert response.status_code == 200, response.text
    return load_workbook(BytesIO(response.content))


def _rows(sheet):
    return [[cell.value for cell in row] for row in sheet.iter_rows()]


def workbook_rows(plan, headers, title):
    return _rows(_workbook(plan, headers)[title])


def test_the_workbook_has_five_sheets_with_plain_headers(owner, plan):
    workbook = _workbook(plan, owner)
    assert workbook.sheetnames == SHEETS
    assert [cell.value for cell in workbook["Account"][1]] == ["Email", "Balance", "Balance date", "Cushion"]
    assert [cell.value for cell in workbook["Income"][1]] == spreadsheet.ITEM_HEADERS
    assert [cell.value for cell in workbook["Bills"][1]] == [*spreadsheet.ITEM_HEADERS, "Can move", "Earliest day", "Latest day"]
    assert [cell.value for cell in workbook["Moved bills"][1]] == ["Bill", "Was due", "Now on", "Moved on", "Type"]
    assert [cell.value for cell in workbook["Next 90 days"][1]] == ["Date", "Money in", "Money out", "Balance", "Below cushion"]
    for sheet in workbook:
        assert sheet.freeze_panes == "A2"
        assert all(cell.font.bold for cell in sheet[1])
        assert all(sheet.column_dimensions[cell.column_letter].width >= 10 for cell in sheet[1])


def test_the_response_is_a_private_download_with_a_fixed_name(owner, plan):
    response = web.get(f"{plan}/export.xlsx", headers=owner)
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    disposition = response.headers["content-disposition"]
    assert re.fullmatch(r'attachment; filename="cash-flow-plan-\d{4}-\d{2}-\d{2}\.xlsx"', disposition)
    assert disposition in {f'attachment; filename="cash-flow-plan-{day.isoformat()}.xlsx"' for day in (TODAY, TODAY + timedelta(days=1))}
    assert response.content[:2] == b"PK"  # A zip file, as every workbook is.


def test_the_name_never_contains_what_people_typed():
    assert spreadsheet.file_name(date(2026, 12, 21)) == "cash-flow-plan-2026-12-21.xlsx"


def test_values_have_real_types_and_formats(owner, plan):
    _income(plan, owner, variance_pct="2.50")
    bill_id = _bill(plan, owner, enabled=False)
    web.put(f"{plan}/cushion", headers=owner, json={"cushion": "100.00"})
    assert web.post(f"{plan}/overrides", headers=owner, json={"item_id": bill_id, "occurrence_date": "2025-07-10", "new_date": "2025-07-11"}).status_code == 200
    workbook = _workbook(plan, owner)

    email, balance, as_of, cushion = workbook["Account"][2]
    assert (email.value, email.data_type) == ("owner@example.com", "s")
    assert (balance.value, balance.data_type, balance.number_format) == (1234.56, "n", "#,##0.00;-#,##0.00")
    assert (as_of.value, as_of.number_format) == (datetime(2025, 6, 2), "yyyy-mm-dd")
    assert as_of.is_date
    assert (cushion.value, cushion.number_format) == (100.0, "#,##0.00;-#,##0.00")

    income = [cell.value for cell in workbook["Income"][2]]
    assert income == ["Pay", 1000.1, "Monthly", datetime(2025, 6, 5), 5, None, 2.5, "Yes"]
    assert workbook["Income"]["D2"].number_format == "yyyy-mm-dd"
    assert workbook["Income"]["G2"].data_type == "n"
    bill = [cell.value for cell in workbook["Bills"][2]]
    assert bill == ["Rent", 750.05, "Monthly", datetime(2025, 6, 10), 10, None, 0.0, "No", "Yes, between two days of the month", 8, 12]

    moved = workbook["Moved bills"][2]
    assert [cell.value for cell in moved[:3]] == ["Rent", datetime(2025, 7, 10), datetime(2025, 7, 11)]
    assert moved[3].is_date and moved[3].number_format == "yyyy-mm-dd"
    assert moved[3].value.date() >= date(2025, 1, 1)
    assert (moved[4].value, moved[4].data_type) == ("Moved", "s")


def test_paid_early_marks_are_told_apart_from_moves(owner, plan):
    moved_id = _bill(plan, owner)
    paid_id = _bill(plan, owner, name="Phone", amount="60.00")
    assert web.post(f"{plan}/overrides", headers=owner, json={"item_id": moved_id, "occurrence_date": "2025-07-10", "new_date": "2025-07-11"}).status_code == 200
    paid = web.post(f"{plan}/bills/{paid_id}/paid-early", headers=owner, json={"due_date": "2025-07-10", "paid_date": "2025-07-01"})
    assert paid.status_code == 200, paid.text
    rows = workbook_rows(plan, owner, "Moved bills")[1:]
    assert [(row[0], row[1], row[2], row[4]) for row in rows] == [
        ("Rent", datetime(2025, 7, 10), datetime(2025, 7, 11), "Moved"),
        ("Phone", datetime(2025, 7, 10), datetime(2025, 7, 1), "Paid early"),
    ]


def test_the_next_90_days_match_the_projection(owner, plan):
    _income(plan, owner, name="Odd pay", amount="100.00", variance_pct="3.33")  # 103.33 exactly.
    _bill(plan, owner, amount="0.10")
    _bill(plan, owner, name="Phone", amount="0.20")
    web.put(f"{plan}/cushion", headers=owner, json={"cushion": "1334.00"})
    projection = web.get(f"{plan}/projection", headers=owner).json()
    sheet = _workbook(plan, owner)["Next 90 days"]
    rows = _rows(sheet)[1:]
    assert len(rows) == len(projection) == 90
    for row, day in zip(rows, projection):
        money_in = sum((Decimal(event["amount"]) for event in day["events"] if event["kind"] == "income"), Decimal("0"))
        money_out = -sum((Decimal(event["amount"]) for event in day["events"] if event["kind"] == "bill"), Decimal("0"))
        closing = Decimal(day["closing_balance"])
        assert row == [datetime.fromisoformat(day["date"]), float(money_in), float(money_out), float(closing), "Yes" if closing < Decimal("1334.00") else "No"]
    # Cents add up without float noise: 1234.56 + 103.33, then less 0.10 and 0.20.
    balances = {row[3] for row in rows}
    assert 1337.89 in balances and 1337.59 in balances
    assert {row[4] for row in rows} == {"Yes", "No"}
    assert all(cell.number_format == "#,##0.00;-#,##0.00" for column in "BCD" for cell in sheet[column][1:])


def test_disabled_items_are_listed_but_not_projected(owner, plan):
    _income(plan, owner, enabled=False)
    workbook = _workbook(plan, owner)
    assert workbook["Income"].max_row == 2
    assert {row[1] for row in _rows(workbook["Next 90 days"])[1:]} == {0.0}


def test_money_is_rounded_to_cents_without_float_surprises():
    assert spreadsheet._number(Decimal("0.1") + Decimal("0.2")) == 0.3
    assert spreadsheet._number(Decimal("103.335")) == 103.34
    assert spreadsheet._number(Decimal("-103.335")) == -103.34
    assert spreadsheet._number(Decimal("999999999999.99")) == 999999999999.99


@pytest.mark.parametrize("start", ["=", "+", "-", "@", "\t", "\r"])
def test_text_that_looks_like_a_formula_stays_text(owner, plan, start):
    name = f"{start}HYPERLINK(\"http://example.invalid\",\"x\")"
    _income(plan, owner, name=name)
    _bill(plan, owner, name=f"{start}1+1")
    workbook = _workbook(plan, owner)
    for cell in (workbook["Income"]["A2"], workbook["Bills"]["A2"]):
        assert cell.data_type == "s"
        assert cell.quotePrefix is True
        # XML turns a carriage return into a line break when read, so compare the rest.
        assert cell.value[1:] in (name[1:], "1+1")
    assert workbook["Income"]["B2"].quotePrefix is False  # Numbers are never escaped.


def test_formula_text_is_never_written_as_a_formula():
    sheet = spreadsheet.Workbook().active
    for value in ["=1+1", "#N/A", "-5", "plain"]:
        cell = sheet.cell(row=1, column=1)
        spreadsheet._write(cell, spreadsheet.Text(value))
        assert (cell.value, cell.data_type) == (value, "s")
        assert cell.quotePrefix is (value[0] in "=-")


def test_names_with_commas_quotes_line_breaks_and_other_alphabets(owner, plan):
    names = ['Rent, flat "B"', "Line one\nline two", "Café Müller ☕ 家賃", "It's #N/A"]
    for name in names:
        _bill(plan, owner, name=name)
    cells = [row[0] for row in workbook_rows(plan, owner, "Bills")[1:]]
    assert cells == names


def test_control_characters_do_not_break_the_file(owner, plan):
    _income(plan, owner, name="Bonus\x01\x1f")
    assert workbook_rows(plan, owner, "Income")[1][0] == "Bonus\ufffd\ufffd"


@pytest.mark.parametrize("character", ["\ufffe", "\uffff"])
def test_characters_xml_cannot_hold_do_not_break_the_file(owner, plan, character):
    _bill(plan, owner, name=f"Water{character}bill")
    assert workbook_rows(plan, owner, "Bills")[1][0] == "Water\ufffdbill"


def test_lone_surrogates_do_not_break_the_file():
    account = Account(Decimal("1.00"), date(2026, 12, 21))
    move = {"bill_name": "Gas\ud800", "occurrence_date": date(2027, 1, 1), "new_date": date(2027, 1, 2), "created_at": "2026-12-21 10:00:00"}
    workbook = load_workbook(BytesIO(spreadsheet.build_workbook(None, account, [], [], [move], [])))
    assert workbook["Moved bills"]["A2"].value == "Gas\ufffd"


@pytest.mark.parametrize("start", ["=", "+", "-", "@", "\t", "\r"])
def test_a_moved_bill_that_looks_like_a_formula_stays_text(owner, plan, start):
    name = f"{start}1+1"
    bill_id = _bill(plan, owner, name=name)
    assert web.post(f"{plan}/overrides", headers=owner, json={"item_id": bill_id, "occurrence_date": "2025-07-10", "new_date": "2025-07-11"}).status_code == 200
    cell = _workbook(plan, owner)["Moved bills"]["A2"]
    assert (cell.data_type, cell.quotePrefix) == ("s", True)
    assert cell.value[1:] == "1+1"


@pytest.mark.parametrize("email", ["=cmd@example.com", "+1@example.com", "-x@example.com", "@x@example.com"])
def test_an_email_that_looks_like_a_formula_stays_text(tmp_path, monkeypatch, email):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "email.sqlite")))
    headers = _sign_in(email)
    account_id = web.post("/api/v1/accounts", headers=headers, json={"starting_balance": "1.00", "as_of": "2025-06-02"}).json()["id"]
    cell = _workbook(f"/api/v1/accounts/{account_id}", headers)["Account"]["A2"]
    assert (cell.value, cell.data_type, cell.quotePrefix) == (email, "s", True)


def test_another_persons_plan_is_not_found(owner, plan):
    stranger = _sign_in("stranger@example.com")
    response = web.get(f"{plan}/export.xlsx", headers=stranger)
    assert response.status_code == 404
    assert "content-disposition" not in response.headers
    assert web.get(f"{plan}/export.xlsx").status_code == 401


def test_a_sample_plan_has_no_email(monkeypatch, tmp_path):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "demo.sqlite")))
    assert api.settings.sample_data  # On unless a server turns it off.
    body = web.post("/api/v1/auth/demo", json={"as_of": TODAY.isoformat()}).json()
    headers = {"Authorization": f"Bearer {body['access_token']}"}
    workbook = _workbook(f"/api/v1/accounts/{body['account_id']}", headers)
    assert workbook["Account"]["A2"].value is None
    assert workbook["Bills"].max_row > 1
    assert not any("@" in str(cell.value) for sheet in workbook for row in sheet.iter_rows() for cell in row)


def test_the_json_export_is_unchanged(owner, plan):
    _income(plan, owner)
    bill_id = _bill(plan, owner)
    web.post(f"{plan}/overrides", headers=owner, json={"item_id": bill_id, "occurrence_date": "2025-07-10", "new_date": "2025-07-11"})
    before = web.get(f"{plan}/export", headers=owner)
    _workbook(plan, owner)
    after = web.get(f"{plan}/export", headers=owner)
    assert before.json() == after.json()
    assert after.headers["content-type"] == "application/json"
    assert "content-disposition" not in after.headers
    assert set(after.json()) == {"email", "account", "incomes", "bills", "overrides"}


def test_it_waits_its_turn_with_other_calculations(owner, plan, monkeypatch):
    monkeypatch.setattr(api, "CALCULATIONS_PER_MINUTE", 1)
    assert web.get(f"{plan}/export.xlsx", headers=owner).status_code == 200
    refused = web.get(f"{plan}/export.xlsx", headers=owner)
    assert refused.status_code == 429
    assert refused.headers["retry-after"] == "60"
    assert web.get(f"{plan}/export", headers=owner).status_code == 200  # The JSON copy has no such limit.


def test_moved_on_reads_both_databases():
    assert spreadsheet._moved_on("2026-12-21 10:30:00") == date(2026, 12, 21)
    assert spreadsheet._moved_on("2026-12-21 10:30:00.123456+00") == date(2026, 12, 21)
    assert spreadsheet._moved_on("not a date") == spreadsheet.Text("not a date")


def test_the_account_row_without_an_email():
    account = Account(Decimal("-5.00"), date(2026, 12, 21), Decimal("0"))
    workbook = load_workbook(BytesIO(spreadsheet.build_workbook(None, account, [], [], [], [])))
    assert [cell.value for cell in workbook["Account"][2]] == [None, -5.0, datetime(2026, 12, 21), 0.0]
    assert workbook.sheetnames == SHEETS
