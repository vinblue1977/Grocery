import json

from api.handler import handler


def call(method: str, path: str, body: dict | str | None = None, token: str | None = None) -> tuple[int, dict]:
    event = {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
        "headers": {"authorization": f"Bearer {token}"} if token else {},
    }
    if body is not None:
        event["body"] = body if isinstance(body, str) else json.dumps(body)
    res = handler(event, None)
    return res["statusCode"], json.loads(res.get("body") or "{}")


def create(name: str = "Victor's iPhone", person: str | None = None) -> dict:
    """A first device; the person defaults to the device name, which keeps older tests' "added by" text unchanged."""
    status, body = call("POST", "/household", {"deviceName": name, "person": name if person is None else person})
    assert status == 201
    return body


def test_health_needs_no_sign_in(table):
    assert call("GET", "/health") == (200, {"ok": True})


def test_create_household_returns_a_working_token(table):
    me = create()
    status, body = call("GET", "/me", token=me["token"])
    assert status == 200
    assert body == {
        "householdId": me["householdId"],
        "deviceId": me["deviceId"],
        "deviceName": "Victor's iPhone",
        "person": "Victor's iPhone",
    }


def test_only_one_household_can_exist(table):
    create()
    status, _ = call("POST", "/household", {"deviceName": "Stranger"})
    assert status == 409


def test_missing_blank_or_invalid_device_names_get_a_default(table):
    status, body = call("POST", "/household", "not json")
    assert status == 201
    assert call("GET", "/me", token=body["token"])[1]["deviceName"] == "Device"
    invite = call("POST", "/invites", token=body["token"])[1]
    joined = call("POST", "/join", {"code": invite["code"], "deviceName": "   "})[1]
    assert call("GET", "/me", token=joined["token"])[1]["deviceName"] == "Device"


def test_long_device_name_is_truncated(table):
    me = create("x" * 100)
    assert len(call("GET", "/me", token=me["token"])[1]["deviceName"]) == 40


def test_invite_lets_a_second_device_join_and_works_once(table):
    me = create()
    status, invite = call("POST", "/invites", token=me["token"])
    assert status == 201
    status, joined = call("POST", "/join", {"code": invite["code"], "deviceName": "Yara's iPhone"})
    assert status == 201
    assert joined["householdId"] == me["householdId"]
    assert call("GET", "/me", token=joined["token"])[0] == 200
    assert call("POST", "/join", {"code": invite["code"], "deviceName": "Another"})[0] == 404


def test_expired_invite_is_rejected(table):
    from api import households
    from api.households import Session

    me = create()
    invite = households.create_invite(table, Session(me["householdId"], me["deviceId"]), now=0)
    assert call("POST", "/join", {"code": invite["code"]})[0] == 404


def test_join_validates_the_code(table):
    assert call("POST", "/join", {})[0] == 400
    assert call("POST", "/join", {"code": 5})[0] == 400
    assert call("POST", "/join", {"code": "nope"})[0] == 404


def test_requests_without_a_valid_token_are_refused(table):
    create()
    assert call("GET", "/me")[0] == 401
    assert call("GET", "/me", token="wrong")[0] == 401
    assert call("GET", "/devices", token="wrong")[0] == 401
    status, _ = call("GET", "/me", token=None)
    assert status == 401
    event = {"rawPath": "/me", "requestContext": {"http": {"method": "GET"}}, "headers": {"authorization": "Basic abc"}}
    assert handler(event, None)["statusCode"] == 401
    assert handler({"rawPath": "/me", "requestContext": {"http": {"method": "GET"}}}, None)["statusCode"] == 401


def test_devices_list_marks_the_current_one(table):
    me = create()
    invite = call("POST", "/invites", token=me["token"])[1]
    joined = call("POST", "/join", {"code": invite["code"], "deviceName": "Yara's iPhone"})[1]
    devices = call("GET", "/devices", token=joined["token"])[1]["devices"]
    assert [d["name"] for d in devices] == ["Victor's iPhone", "Yara's iPhone"]
    assert [d["current"] for d in devices] == [False, True]


def test_revoking_a_device_signs_it_out(table):
    me = create()
    invite = call("POST", "/invites", token=me["token"])[1]
    joined = call("POST", "/join", {"code": invite["code"], "deviceName": "Yara's iPhone"})[1]
    assert call("DELETE", f"/devices/{joined['deviceId']}", token=me["token"])[0] == 204
    assert call("GET", "/me", token=joined["token"])[0] == 401
    assert call("GET", "/me", token=me["token"])[0] == 200
    assert call("DELETE", f"/devices/{joined['deviceId']}", token=me["token"])[0] == 404


def test_a_device_can_rename_itself(table):
    me = create()
    status, body = call("PATCH", f"/devices/{me['deviceId']}", {"name": "  Victor's iPad "}, token=me["token"])
    assert (status, body) == (200, {"deviceId": me["deviceId"], "name": "Victor's iPad"})
    assert call("GET", "/me", token=me["token"])[1]["deviceName"] == "Victor's iPad"
    assert call("GET", "/devices", token=me["token"])[1]["devices"][0]["name"] == "Victor's iPad"


def test_device_rename_is_cleaned_and_capped(table):
    me = create()
    path = f"/devices/{me['deviceId']}"
    assert call("PATCH", path, {"name": "x" * 100}, token=me["token"])[1]["name"] == "x" * 40
    assert call("PATCH", path, {"name": "  Yara  "}, token=me["token"])[1]["name"] == "Yara"


def test_a_blank_device_rename_is_refused_and_keeps_the_old_name(table):
    me = create("Victor")
    path = f"/devices/{me['deviceId']}"
    for body in ({"name": "   "}, {}, {"name": 5}):
        assert call("PATCH", path, body, token=me["token"])[0] == 400
    assert call("GET", "/me", token=me["token"])[1]["deviceName"] == "Victor"


def test_a_device_cannot_rename_another_one(table):
    me = create()
    invite = call("POST", "/invites", token=me["token"])[1]
    joined = call("POST", "/join", {"code": invite["code"], "deviceName": "Yara's iPhone"})[1]
    assert call("PATCH", f"/devices/{joined['deviceId']}", {"name": "Hacked"}, token=me["token"])[0] == 404
    assert call("PATCH", "/devices/nope", {"name": "Hacked"}, token=me["token"])[0] == 404
    names = [d["name"] for d in call("GET", "/devices", token=me["token"])[1]["devices"]]
    assert names == ["Victor's iPhone", "Yara's iPhone"]


def test_a_revoked_device_cannot_rename_or_come_back(table):
    me = create()
    invite = call("POST", "/invites", token=me["token"])[1]
    joined = call("POST", "/join", {"code": invite["code"], "deviceName": "Yara"})[1]
    assert call("DELETE", f"/devices/{joined['deviceId']}", token=me["token"])[0] == 204
    assert call("PATCH", f"/devices/{joined['deviceId']}", {"name": "Back"}, token=joined["token"])[0] == 401
    # Token still valid but the record gone (a race): the conditional update must not recreate it.
    key = {"PK": f"H#{me['householdId']}", "SK": f"DEVICE#{me['deviceId']}"}
    table.delete_item(Key=key)
    assert call("PATCH", f"/devices/{me['deviceId']}", {"name": "Ghost"}, token=me["token"])[0] == 404
    assert "Item" not in table.get_item(Key=key)


def test_renaming_needs_sign_in(table):
    me = create()
    assert call("PATCH", f"/devices/{me['deviceId']}", {"name": "X"})[0] == 401


def test_unknown_route_is_404_when_signed_in(table):
    me = create()
    assert call("GET", "/nope", token=me["token"])[0] == 404


def test_the_only_device_cannot_be_removed(table):
    me = create()
    status, body = call("DELETE", f"/devices/{me['deviceId']}", token=me["token"])
    assert status == 409
    assert "only device" in body["error"]
    assert call("GET", "/me", token=me["token"])[0] == 200


def test_a_device_can_remove_itself_when_another_remains(table):
    me = create()
    invite = call("POST", "/invites", token=me["token"])[1]
    joined = call("POST", "/join", {"code": invite["code"], "deviceName": "Yara"})[1]
    assert call("DELETE", f"/devices/{me['deviceId']}", token=joined["token"])[0] == 204
    assert call("GET", "/me", token=me["token"])[0] == 401
    assert call("GET", "/me", token=joined["token"])[0] == 200


def test_me_is_refused_when_the_device_record_is_missing(table):
    me = create()
    table.delete_item(Key={"PK": f"H#{me['householdId']}", "SK": f"DEVICE#{me['deviceId']}"})
    assert call("GET", "/me", token=me["token"])[0] == 401


def test_a_failed_claim_leaves_nothing_behind(table):
    create()
    before = table.scan()["Count"]
    assert call("POST", "/household", {"deviceName": "Stranger"})[0] == 409
    assert table.scan()["Count"] == before


def test_health_does_not_touch_the_table(monkeypatch):
    from api import handler as h

    h.get_table.cache_clear()
    monkeypatch.delenv("TABLE_NAME", raising=False)
    assert call("GET", "/health") == (200, {"ok": True})


def join_as(me: dict, person: str, device: str = "iPhone") -> dict:
    invite = call("POST", "/invites", token=me["token"])[1]
    joined = call("POST", "/join", {"code": invite["code"], "deviceName": device})[1]
    assert call("PUT", "/me/person", {"name": person}, joined["token"])[0] == 200
    return joined


def test_a_joined_device_has_no_person_until_it_picks_one(table):
    me = create("iPhone", "Victor")
    invite = call("POST", "/invites", token=me["token"])[1]
    joined = call("POST", "/join", {"code": invite["code"], "deviceName": "iPad"})[1]
    assert call("GET", "/me", token=joined["token"])[1]["person"] == ""
    assert call("GET", "/people", token=joined["token"])[1] == {"people": ["Victor"]}
    costco = next(s["id"] for s in call("GET", "/sync", token=joined["token"])[1]["stores"] if s["name"] == "Costco")
    assert call("POST", "/items", {"storeId": costco, "name": "Milk"}, joined["token"])[1]["addedBy"] == "Someone"


def test_picking_a_person_names_new_items_and_a_second_device_can_share_the_person(table):
    me = create("iPhone", "Victor")
    yara = join_as(me, "Yara", "iPhone")
    second = join_as(me, "Yara", "iPad")
    assert call("GET", "/people", token=me["token"])[1] == {"people": ["Victor", "Yara"]}
    assert call("GET", "/me", token=second["token"])[1]["person"] == "Yara"
    costco = next(s["id"] for s in call("GET", "/sync", token=yara["token"])[1]["stores"] if s["name"] == "Costco")
    item = call("POST", "/items", {"storeId": costco, "name": "Milk"}, second["token"])[1]
    assert item["addedBy"] == "Yara"
    devices = call("GET", "/devices", token=me["token"])[1]["devices"]
    assert [(d["name"], d["person"]) for d in devices] == [("iPhone", "Victor"), ("iPhone", "Yara"), ("iPad", "Yara")]


def test_a_device_made_before_people_existed_uses_its_name_as_the_person(table):
    me = create()
    table.update_item(Key={"PK": f"H#{me['householdId']}", "SK": f"DEVICE#{me['deviceId']}"}, UpdateExpression="REMOVE person")
    assert call("GET", "/me", token=me["token"])[1]["person"] == "Victor's iPhone"
    assert call("GET", "/people", token=me["token"])[1] == {"people": ["Victor's iPhone"]}


def test_changing_the_person_needs_a_name_and_a_signed_in_device(table):
    me = create("iPhone", "Victor")
    assert call("PUT", "/me/person", {"name": "  "}, me["token"])[0] == 400
    assert call("PUT", "/me/person", {}, me["token"])[0] == 400
    assert call("PUT", "/me/person", {"name": "Vic"})[0] == 401
    assert call("PUT", "/me/person", {"name": "x" * 99}, me["token"])[1] == {"person": "x" * 40}
    table.delete_item(Key={"PK": f"H#{me['householdId']}", "SK": f"DEVICE#{me['deviceId']}"})
    assert call("PUT", "/me/person", {"name": "Vic"}, me["token"])[0] == 401
    assert table.scan()["Count"] == 2  # the removed device was not recreated (household claim and token remain)


def test_renaming_a_device_from_before_people_existed_keeps_its_old_name_as_the_person(table):
    me = create("Yara")
    table.update_item(Key={"PK": f"H#{me['householdId']}", "SK": f"DEVICE#{me['deviceId']}"}, UpdateExpression="REMOVE person")
    assert call("PATCH", f"/devices/{me['deviceId']}", {"name": "Yara iPad"}, me["token"])[0] == 200
    assert call("GET", "/me", token=me["token"])[1]["person"] == "Yara"
    assert call("PATCH", f"/devices/{me['deviceId']}", {"name": "Yara iPhone"}, me["token"])[0] == 200
    assert call("GET", "/me", token=me["token"])[1]["person"] == "Yara"


def test_people_are_listed_once_whatever_the_capitalisation(table):
    me = create("iPhone", "Yara")
    join_as(me, "yara", "iPad")
    assert call("GET", "/people", token=me["token"])[1] == {"people": ["Yara"]}


def test_a_person_picks_a_colour_that_every_device_of_theirs_and_everyone_else_sees(table):
    me = create("iPhone", "Victor")
    yara = join_as(me, "Yara", "iPhone")
    assert call("GET", "/sync", token=me["token"])[1]["colors"] == {}
    assert call("PUT", "/me/color", {"color": "#7bd389"}, yara["token"]) == (200, {"color": "#7bd389"})
    ipad = join_as(me, "Yara's iPad", "iPad")  # the same person: Yara
    assert call("PUT", "/me/color", {"color": "#f5b942"}, ipad["token"])[0] == 200
    for device in (me, yara, ipad):
        assert call("GET", "/sync", token=device["token"])[1]["colors"] == {"yara": "#f5b942"}


def test_only_the_offered_colours_are_accepted_and_a_name_is_needed_first(table):
    me = create("iPhone", "Victor")
    for bad in ("#000000", "red", None, 5, ["#6aa9ff"]):
        assert call("PUT", "/me/color", {"color": bad}, me["token"])[0] == 400
    invite = call("POST", "/invites", token=me["token"])[1]
    nameless = call("POST", "/join", {"code": invite["code"], "deviceName": "iPad"})[1]
    assert call("PUT", "/me/color", {"color": "#6aa9ff"}, nameless["token"])[0] == 400
    assert call("PUT", "/me/color", {"color": "#6aa9ff"})[0] == 401
    table.delete_item(Key={"PK": f"H#{me['householdId']}", "SK": f"DEVICE#{me['deviceId']}"})
    assert call("PUT", "/me/color", {"color": "#6aa9ff"}, me["token"])[0] == 401


def test_an_unexpected_error_is_logged_and_answers_a_json_500(table, monkeypatch, caplog):
    me = create()

    def boom(*_args):
        raise RuntimeError("boom")

    monkeypatch.setattr("api.handler.lists.sync", boom)
    status, body = call("GET", "/sync", token=me["token"])
    assert (status, body) == (500, {"error": "something went wrong, try again"})
    assert any(r.levelname == "ERROR" and "GET /sync" in r.getMessage() and r.exc_info for r in caplog.records)


def test_a_failure_before_routing_is_also_a_json_500(table, monkeypatch):
    def boom():
        raise RuntimeError("no table")

    monkeypatch.setattr("api.handler.get_table", boom)
    assert call("GET", "/me") == (500, {"error": "something went wrong, try again"})
