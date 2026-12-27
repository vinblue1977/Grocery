import pytest
from botocore.exceptions import ClientError
from test_api import call, create, join_as

from api import handler


@pytest.fixture
def me(table):
    return create("Victor")


def sync(me) -> dict:
    status, body = call("GET", "/sync", token=me["token"])
    assert status == 200
    return body


def store_id(me, name: str) -> str:
    return next(s["id"] for s in sync(me)["stores"] if s["name"] == name)


def add(me, store: str, name: str, **extra) -> dict:
    status, body = call("POST", "/items", {"storeId": store, "name": name, **extra}, me["token"])
    assert status == 201, body
    return body


def test_first_sync_creates_the_default_stores_once(me):
    first = sync(me)
    assert [s["name"] for s in first["stores"]] == ["Costco", "Patel", "Butcher"]
    assert first["items"] == []
    assert [s["id"] for s in sync(me)["stores"]] == [s["id"] for s in first["stores"]]


def test_deleting_every_store_sticks(me):
    for s in sync(me)["stores"]:
        assert call("DELETE", f"/stores/{s['id']}", token=me["token"])[0] == 204
    assert sync(me)["stores"] == []


def test_add_and_check_off_an_item(me):
    costco = store_id(me, "Costco")
    item = add(me, costco, "  Milk   2 gal ", note="whole")
    assert item["name"] == "Milk 2 gal"
    assert item["note"] == "whole"
    assert item["checked"] is False
    assert item["addedBy"] == "Victor"
    status, updated = call("PATCH", f"/items/{item['id']}", {"checked": True}, me["token"])
    assert status == 200
    assert updated["checked"] is True
    assert sync(me)["items"][0]["checked"] is True


def test_edit_and_delete_an_item(me):
    item = add(me, store_id(me, "Patel"), "Dal")
    status, body = call("PATCH", f"/items/{item['id']}", {"name": "Toor dal", "note": "1 kg"}, me["token"])
    assert (status, body["name"], body["note"]) == (200, "Toor dal", "1 kg")
    assert call("DELETE", f"/items/{item['id']}", token=me["token"])[0] == 204
    assert sync(me)["items"] == []
    assert call("DELETE", f"/items/{item['id']}", token=me["token"])[0] == 404


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "/items", {"storeId": "nope", "name": "x"}),
        ("POST", "/items", {"name": "x"}),
        ("POST", "/items", {"storeId": 5, "name": "x"}),
        ("PATCH", "/items/nope", {"checked": True}),
        ("PATCH", "/stores/nope", {"name": "x"}),
        ("DELETE", "/stores/nope", None),
        ("POST", "/stores/nope/clear", None),
        ("GET", "/nothing", None),
        ("PUT", "/stores", None),
    ],
)
def test_unknown_targets_are_404_or_400(me, method, path, body):
    status, _ = call(method, path, body, me["token"])
    assert status in (400, 404)


def test_bad_values_are_rejected(me):
    costco = store_id(me, "Costco")
    for body in ({"storeId": costco, "name": "   "}, {"storeId": costco, "name": 7}, {"storeId": costco}):
        assert call("POST", "/items", body, me["token"])[0] == 400
    item = add(me, costco, "Eggs")
    assert call("PATCH", f"/items/{item['id']}", {"checked": "yes"}, me["token"])[0] == 400
    assert call("PATCH", f"/items/{item['id']}", {"name": ""}, me["token"])[0] == 400
    assert call("POST", "/stores", {"name": ""}, me["token"])[0] == 400


def test_long_text_is_cut(me):
    item = add(me, store_id(me, "Costco"), "x" * 500, note="y" * 500)
    assert (len(item["name"]), len(item["note"])) == (80, 120)


def test_stores_can_be_added_renamed_and_removed_with_their_items(me):
    sync(me)  # creates the default stores first
    status, store = call("POST", "/stores", {"name": "Trader Joe's"}, me["token"])
    assert status == 201
    assert store["order"] == 3
    assert call("PATCH", f"/stores/{store['id']}", {"name": "TJ's"}, me["token"])[1]["name"] == "TJ's"
    add(me, store["id"], "Cookies")
    keep = add(me, store_id(me, "Costco"), "Eggs")
    assert call("DELETE", f"/stores/{store['id']}", token=me["token"])[0] == 204
    assert [i["id"] for i in sync(me)["items"]] == [keep["id"]]
    assert "TJ's" not in [s["name"] for s in sync(me)["stores"]]


def test_clear_checked_only_removes_ticked_items_in_that_store(me):
    costco, patel = store_id(me, "Costco"), store_id(me, "Patel")
    done, todo, other = add(me, costco, "Eggs"), add(me, costco, "Milk"), add(me, patel, "Rice")
    call("PATCH", f"/items/{done['id']}", {"checked": True}, me["token"])
    call("PATCH", f"/items/{other['id']}", {"checked": True}, me["token"])
    status, body = call("POST", f"/stores/{costco}/clear", token=me["token"])
    assert (status, body) == (200, {"removed": 1, "resting": 0})
    assert {i["id"] for i in sync(me)["items"]} == {todo["id"], other["id"]}


def test_both_people_see_the_same_list_and_who_added_what(me):
    yara = join_as(me, "Yara")
    add(me, store_id(me, "Costco"), "Milk")
    add(yara, store_id(yara, "Costco"), "Bananas")
    seen = sync(yara)["items"]
    assert [(i["name"], i["addedBy"]) for i in seen] == [("Milk", "Victor"), ("Bananas", "Yara")]
    assert sync(me)["items"] == seen


def test_limits_on_stores_and_items(me, monkeypatch):
    from api import lists

    sync(me)  # creates the three default stores
    monkeypatch.setattr(lists, "MAX_STORES", 3)
    assert call("POST", "/stores", {"name": "Fourth"}, me["token"])[0] == 400
    monkeypatch.setattr(lists, "MAX_ITEMS", 1)
    costco = store_id(me, "Costco")
    add(me, costco, "One")
    assert call("POST", "/items", {"storeId": costco, "name": "Two"}, me["token"])[0] == 400


def test_lists_need_sign_in(table):
    create()
    assert call("GET", "/sync")[0] == 401
    assert call("POST", "/items", {"storeId": "x", "name": "y"})[0] == 401


def test_editing_a_deleted_item_or_store_does_not_bring_it_back(me):
    costco = store_id(me, "Costco")
    item = add(me, costco, "Milk")
    assert call("DELETE", f"/items/{item['id']}", token=me["token"])[0] == 204
    assert call("PATCH", f"/items/{item['id']}", {"checked": True}, me["token"])[0] == 404
    assert call("DELETE", f"/stores/{costco}", token=me["token"])[0] == 204
    assert call("PATCH", f"/stores/{costco}", {"name": "Back again"}, me["token"])[0] == 404
    assert sync(me)["items"] == []
    assert "Costco" not in [s["name"] for s in sync(me)["stores"]]


def test_checking_an_item_keeps_a_concurrent_note_edit(me):
    item = add(me, store_id(me, "Costco"), "Milk")
    call("PATCH", f"/items/{item['id']}", {"note": "whole"}, me["token"])
    call("PATCH", f"/items/{item['id']}", {"checked": True}, me["token"])
    assert sync(me)["items"][0] | {"updatedAt": 0} == {**item, "note": "whole", "checked": True, "updatedAt": 0}


def test_adding_to_a_store_deleted_a_moment_ago_fails_cleanly(me):
    costco = store_id(me, "Costco")
    call("DELETE", f"/stores/{costco}", token=me["token"])
    assert call("POST", "/items", {"storeId": costco, "name": "Late"}, me["token"])[0] == 404
    assert table_item_count(me) == 0


def table_item_count(me) -> int:
    from api.handler import get_table

    return len([r for r in get_table().scan()["Items"] if r["SK"].startswith("ITEM#")])


def test_orphaned_items_never_show(me):
    from api.handler import get_table

    sync(me)
    get_table().put_item(
        Item={
            "PK": f"H#{me['householdId']}",
            "SK": "ITEM#ghost",
            "id": "ghost",
            "storeId": "gone",
            "name": "x",
            "checked": False,
            "addedBy": "V",
            "updatedAt": 1,
        }
    )
    assert sync(me)["items"] == []


def test_seeding_twice_creates_one_set_of_stores(me):
    from api import lists
    from api.handler import get_table
    from api.households import Session

    session = Session(me["householdId"], me["deviceId"])
    lists._seed_defaults(get_table(), session)
    lists._seed_defaults(get_table(), session)  # a concurrent first sync: the second one loses the marker race and adds nothing
    assert [s["name"] for s in sync(me)["stores"]] == ["Costco", "Patel", "Butcher"]


def freq(me, store: str | None = None) -> list[dict]:
    rows = sync(me)["frequent"]
    return [r for r in rows if store is None or r["storeId"] == store]


def put_freq(me, store: str, name: str, **changes):
    return call("PUT", "/frequent", {"storeId": store, "name": name, **changes}, me["token"])


def test_an_item_added_three_times_is_suggested_for_that_store(me):
    costco, patel = store_id(me, "Costco"), store_id(me, "Patel")
    for _ in range(2):
        add(me, costco, "Milk")
    assert freq(me) == []  # twice is not often yet
    add(me, costco, "milk")  # case does not matter
    assert [(f["name"], f["count"], f["storeId"]) for f in freq(me)] == [("milk", 3, costco)]
    assert freq(me, patel) == []  # counts are per store


def test_scanned_items_count_too(me):
    costco = store_id(me, "Costco")
    for _ in range(3):
        status, _body = call("POST", "/items/bulk", {"items": [{"name": "Eggs", "note": "", "storeId": costco}]}, me["token"])
        assert status == 201
        for item in sync(me)["items"]:
            call("DELETE", f"/items/{item['id']}", token=me["token"])  # so the next scan is not skipped as a duplicate
    assert [f["name"] for f in freq(me)] == ["Eggs"]


def test_pinning_shows_an_item_at_once_and_hiding_removes_it(me):
    costco = store_id(me, "Costco")
    status, body = put_freq(me, costco, "Saffron", pinned=True)
    assert status == 200 and body["pinned"] is True and body["count"] == 0
    assert [(f["name"], f["pinned"]) for f in freq(me)] == [("Saffron", True)]
    assert put_freq(me, costco, "saffron", hidden=True)[1]["pinned"] is False  # hiding un-pins
    assert freq(me) == []
    put_freq(me, costco, "Saffron", pinned=True)  # pinning brings it back
    assert [f["name"] for f in freq(me)] == ["Saffron"]


def test_a_hidden_item_stays_hidden_even_as_it_keeps_being_added(me):
    costco = store_id(me, "Costco")
    put_freq(me, costco, "Milk", hidden=True)
    for _ in range(4):
        add(me, costco, "Milk")
    assert freq(me) == []


def test_pinned_come_first_then_most_added(me):
    costco = store_id(me, "Costco")
    for name, times in (("Rice", 3), ("Milk", 5)):
        for _ in range(times):
            add(me, costco, name)
    put_freq(me, costco, "Saffron", pinned=True)
    assert [f["name"] for f in freq(me)] == ["Saffron", "Milk", "Rice"]


def test_deleting_a_store_forgets_its_suggestions(me):
    costco = store_id(me, "Costco")
    for _ in range(3):
        add(me, costco, "Milk")
    assert call("DELETE", f"/stores/{costco}", token=me["token"])[0] == 204
    assert freq(me) == []
    assert call("GET", "/sync", token=me["token"])[1]["stores"]  # the others are untouched


def test_frequent_validation(me):
    costco = store_id(me, "Costco")
    assert put_freq(me, costco, "", pinned=True)[0] == 400
    assert put_freq(me, costco, "Milk")[0] == 400  # neither pinned nor hidden
    assert put_freq(me, costco, "Milk", pinned="yes")[0] == 400
    assert put_freq(me, "nope", "Milk", pinned=True)[0] == 404
    assert call("PUT", "/frequent", {"name": "Milk", "pinned": True}, me["token"])[0] == 400  # no store
    assert call("PUT", "/frequent", {"storeId": costco, "name": "Milk", "pinned": True})[0] == 401  # signed out


def test_the_history_is_capped_and_pinned_names_survive(me, table, monkeypatch):
    from api import lists

    monkeypatch.setattr(lists, "MAX_FREQ", 3)
    costco = store_id(me, "Costco")
    put_freq(me, costco, "Saffron", pinned=True)
    for name in ("A", "B", "C"):
        add(me, costco, name)
    sync(me)  # trims on read
    rows = table.query(KeyConditionExpression="PK = :pk", ExpressionAttributeValues={":pk": f"H#{me['householdId']}"})["Items"]
    kept = [r["SK"] for r in rows if r["SK"].startswith("FREQ#")]
    assert len(kept) == 3 and any(sk.endswith("#saffron") for sk in kept)


def test_sync_clears_history_of_stores_that_no_longer_exist(me, table):
    table.put_item(
        Item={
            "PK": f"H#{me['householdId']}",
            "SK": "FREQ#gone#milk",
            "storeId": "gone",
            "name": "Milk",
            "count": 9,
            "pinned": False,
            "hidden": False,
            "updatedAt": 1,
        }
    )
    sync(me)
    rows = table.query(KeyConditionExpression="PK = :pk", ExpressionAttributeValues={":pk": f"H#{me['householdId']}"})["Items"]
    assert not any(r["SK"].startswith("FREQ#gone") for r in rows)


def test_the_cap_never_forgets_a_hidden_choice(me, table, monkeypatch):
    from api import lists

    monkeypatch.setattr(lists, "MAX_FREQ", 2)
    costco = store_id(me, "Costco")
    put_freq(me, costco, "Milk", hidden=True)  # count 0, the lowest, yet it must survive
    for name in ("A", "B", "C"):
        add(me, costco, name)
    sync(me)
    rows = table.query(KeyConditionExpression="PK = :pk", ExpressionAttributeValues={":pk": f"H#{me['householdId']}"})["Items"]
    kept = {r["SK"] for r in rows if r["SK"].startswith("FREQ#")}
    assert any(sk.endswith("#milk") for sk in kept)


def post(me, path: str, body: dict):
    return call("POST", path, body, me["token"])


def test_an_item_added_twice_with_the_same_id_is_created_once(me):
    costco = store_id(me, "Costco")
    first = post(me, "/items", {"storeId": costco, "name": "Milk", "id": "a" * 12})
    assert first[0] == 201 and first[1]["id"] == "a" * 12
    again = post(me, "/items", {"storeId": costco, "name": "Milk", "id": "a" * 12})
    assert again[0] == 200 and again[1]["id"] == "a" * 12  # a replay returns what is already there
    assert [i["name"] for i in sync(me)["items"]] == ["Milk"]


def test_a_replayed_add_does_not_count_twice_toward_suggestions(me):
    costco = store_id(me, "Costco")
    for _ in range(4):
        post(me, "/items", {"storeId": costco, "name": "Milk", "id": "b" * 12})  # one real add, replayed three times
    add(me, costco, "Milk")  # the second real add
    assert freq(me) == []  # two real adds: not yet often
    add(me, costco, "Milk")  # the third
    assert [f["count"] for f in freq(me)] == [3]


def test_a_replayed_add_returns_the_existing_item_even_after_it_was_checked_off(me):
    costco = store_id(me, "Costco")
    item = post(me, "/items", {"storeId": costco, "name": "Eggs", "id": "c" * 16})[1]
    assert call("PATCH", f"/items/{item['id']}", {"checked": True}, me["token"])[0] == 200
    again = post(me, "/items", {"storeId": costco, "name": "Eggs", "id": "c" * 16})
    assert again[0] == 200 and again[1]["checked"] is True  # not turned back into a new unchecked item


def test_a_store_added_twice_with_the_same_id_is_created_once(me):
    first = post(me, "/stores", {"name": "Aldi", "id": "d" * 12})
    assert first[0] == 201
    again = post(me, "/stores", {"name": "Aldi", "id": "d" * 12})
    assert again[0] == 200 and again[1] == first[1]
    assert [s["name"] for s in sync(me)["stores"]].count("Aldi") == 1


@pytest.mark.parametrize("bad", ["short", "G" * 12, "a" * 33, "../../x" * 3, 12345, ""])
def test_a_bad_client_id_is_rejected(me, bad):
    costco = store_id(me, "Costco")
    assert post(me, "/items", {"storeId": costco, "name": "Milk", "id": bad})[0] == 400
    assert post(me, "/stores", {"name": "Aldi", "id": bad})[0] == 400


def test_a_replayed_add_into_a_deleted_store_is_not_found(me):
    costco = store_id(me, "Costco")
    call("DELETE", f"/stores/{costco}", token=me["token"])
    assert post(me, "/items", {"storeId": costco, "name": "Milk", "id": "f" * 12})[0] == 404


def test_an_id_already_used_for_a_different_item_or_store_is_rejected(me):
    costco, patel = store_id(me, "Costco"), store_id(me, "Patel")
    post(me, "/items", {"storeId": costco, "name": "Milk", "id": "1" * 12})
    assert post(me, "/items", {"storeId": patel, "name": "Milk", "id": "1" * 12})[0] == 400  # other store
    assert post(me, "/items", {"storeId": costco, "name": "Eggs", "id": "1" * 12})[0] == 400  # other name
    assert post(me, "/items", {"storeId": costco, "name": "MILK", "id": "1" * 12})[0] == 200  # same item, any case
    post(me, "/stores", {"name": "Aldi", "id": "2" * 12})
    assert post(me, "/stores", {"name": "Lidl", "id": "2" * 12})[0] == 400


def test_a_lost_race_with_a_concurrent_replay_returns_the_winner(me, monkeypatch):
    from api import lists

    costco = store_id(me, "Costco")

    def other_request_wins(table, ops):
        table.put_item(Item=ops[1]["Put"]["Item"])  # the same add lands first, so this transaction is cancelled
        return False

    monkeypatch.setattr(lists, "transact", other_request_wins)
    status, body = post(me, "/items", {"storeId": costco, "name": "Milk", "id": "3" * 12})
    assert status == 200 and body["id"] == "3" * 12
    assert [i["name"] for i in sync(me)["items"]] == ["Milk"]


def test_a_transaction_that_lost_to_another_write_is_retryable_not_not_found(me, monkeypatch):
    from api import lists

    costco = store_id(me, "Costco")  # first sync seeds the default stores, so look it up before patching
    monkeypatch.setattr(lists, "transact", lambda table, ops: False)  # cancelled, yet the store exists
    status, _body = post(me, "/items", {"storeId": costco, "name": "Milk", "id": "4" * 12})
    assert status == 503
    assert sync(me)["items"] == []  # nothing was saved


def test_a_store_add_that_loses_the_race_returns_the_winner(me, table):
    from api import lists
    from api.households import Session

    session = Session(household_id=me["householdId"], device_id=me["deviceId"])
    real_get = table.get_item
    calls = {"n": 0}

    def first_lookup_misses(**kwargs):
        calls["n"] += 1
        return {} if calls["n"] == 1 else real_get(**kwargs)

    table.put_item(Item={"PK": f"H#{me['householdId']}", "SK": f"STORE#{'5' * 12}", "id": "5" * 12, "name": "Aldi", "order": 9})
    table.get_item = first_lookup_misses  # type: ignore[method-assign]
    store, created = lists.add_store(table, session, "Aldi", "5" * 12)
    assert created is False and store["id"] == "5" * 12


def test_an_item_can_move_to_another_store_and_keeps_everything_else(me):
    costco, patel = store_id(me, "Costco"), store_id(me, "Patel")
    item = add(me, costco, "Dal", note="1 kg")
    status, moved = call("PATCH", f"/items/{item['id']}", {"storeId": patel}, me["token"])
    assert status == 200
    assert (moved["storeId"], moved["name"], moved["note"], moved["addedBy"]) == (patel, "Dal", "1 kg", "Victor")
    assert [(i["name"], i["storeId"]) for i in sync(me)["items"]] == [("Dal", patel)]


def test_moving_to_a_store_that_does_not_exist_is_refused(me):
    costco = store_id(me, "Costco")
    item = add(me, costco, "Dal")
    for bad in ("nope", None, 7, ["x"]):
        assert call("PATCH", f"/items/{item['id']}", {"storeId": bad}, me["token"])[0] == 400
    assert sync(me)["items"][0]["storeId"] == costco


def patch(me, item, **changes):
    return call("PATCH", f"/items/{item['id']}", changes, me["token"])


def test_an_item_can_be_set_to_repeat_and_only_to_the_offered_intervals(me):
    item = add(me, store_id(me, "Costco"), "Milk")
    assert (item["repeatDays"], item["returnsAt"]) == (0, 0)
    status, body = patch(me, item, repeatDays=7)
    assert (status, body["repeatDays"], body["returnsAt"]) == (200, 7, 0)
    for bad in (3, -1, "7", None, True, 7.5):
        assert patch(me, item, repeatDays=bad)[0] == 400
    assert patch(me, item, repeatDays=0)[1]["repeatDays"] == 0


def test_done_shopping_deletes_normal_items_and_rests_repeating_ones(me):
    costco = store_id(me, "Costco")
    milk, eggs = add(me, costco, "Milk"), add(me, costco, "Eggs")
    patch(me, milk, repeatDays=7)
    for item in (milk, eggs):
        patch(me, item, checked=True)
    status, body = call("POST", f"/stores/{costco}/clear", token=me["token"])
    assert (status, body) == (200, {"removed": 1, "resting": 1})
    [rest] = sync(me)["items"]
    assert (rest["name"], rest["checked"], rest["repeatDays"]) == ("Milk", False, 7)
    assert rest["returnsAt"] > sync(me)["now"] + 6 * 86_400_000  # about a week from now


def test_a_resting_item_comes_back_when_its_interval_is_over_and_can_be_brought_back_early(me, table):
    costco = store_id(me, "Costco")
    milk = add(me, costco, "Milk")
    patch(me, milk, repeatDays=7)
    assert patch(me, milk, resting=True)[1]["returnsAt"] > 0
    assert sync(me)["items"][0]["returnsAt"] > 0  # still resting
    key = {"PK": f"H#{me['householdId']}", "SK": f"ITEM#{milk['id']}"}
    table.update_item(Key=key, UpdateExpression="SET boughtAt = :t", ExpressionAttributeValues={":t": 1})  # long ago
    [back] = sync(me)["items"]
    assert (back["returnsAt"], back["checked"], back["repeatDays"]) == (0, False, 7)
    assert "boughtAt" not in table.get_item(Key=key)["Item"]  # stored, so the other phone sees it too
    assert patch(me, milk, resting=True)[0] == 200
    assert patch(me, milk, resting=False)[1]["returnsAt"] == 0  # "Add now"


def test_resting_needs_a_repeat_and_a_boolean(me):
    item = add(me, store_id(me, "Costco"), "Milk")
    assert patch(me, item, resting=True)[0] == 400  # does not repeat
    assert patch(me, item, repeatDays=7, resting="yes")[0] == 400


def test_changing_the_interval_of_a_resting_item_moves_its_return_day(me):
    item = add(me, store_id(me, "Costco"), "Milk")
    patch(me, item, repeatDays=7)
    week = patch(me, item, resting=True)[1]["returnsAt"]
    month = patch(me, item, repeatDays=30)[1]["returnsAt"]
    assert month - week == 23 * 86_400_000


def test_a_scan_adds_an_item_that_is_resting_instead_of_skipping_it(me):
    costco = store_id(me, "Costco")
    milk = add(me, costco, "Milk")
    patch(me, milk, repeatDays=7)
    patch(me, milk, resting=True)
    status, body = call("POST", "/items/bulk", {"items": [{"name": "milk", "storeId": costco}]}, me["token"])
    assert (status, body) == (201, {"added": 1, "skipped": 0})


def test_only_whole_number_intervals_are_accepted(me):
    item = add(me, store_id(me, "Costco"), "Milk")
    assert patch(me, item, repeatDays=7.0)[0] == 400
    assert patch(me, item, repeatDays=7)[0] == 200


def test_waking_never_undoes_a_rest_that_started_after_it_was_read(me, table):
    from api import lists

    costco = store_id(me, "Costco")
    milk = add(me, costco, "Milk")
    patch(me, milk, repeatDays=7)
    key = {"PK": f"H#{me['householdId']}", "SK": f"ITEM#{milk['id']}"}
    table.update_item(Key=key, UpdateExpression="SET boughtAt = :t", ExpressionAttributeValues={":t": 1})
    stale = [table.get_item(Key=key)["Item"]]  # read while the old rest was over...
    patch(me, milk, resting=True)  # ...then Done shopping starts a fresh one
    session = lists.Session(me["householdId"], me["deviceId"])
    lists._wake_due(table, session, stale)
    assert table.get_item(Key=key)["Item"]["boughtAt"] > 1  # still resting


def test_done_shopping_survives_a_repeating_item_deleted_meanwhile(me, monkeypatch):
    from api import lists

    costco = store_id(me, "Costco")
    milk, eggs = add(me, costco, "Milk"), add(me, costco, "Eggs")
    patch(me, milk, repeatDays=7)
    for item in (milk, eggs):
        patch(me, item, checked=True)
    real = lists._all

    def read_then_lose_milk(table, session):
        rows = real(table, session)
        table.delete_item(
            Key={"PK": f"H#{me['householdId']}", "SK": f"ITEM#{milk['id']}"}
        )  # the other phone, just after the read
        return rows

    monkeypatch.setattr(lists, "_all", read_then_lose_milk)
    status, body = call("POST", f"/stores/{costco}/clear", token=me["token"])
    assert (status, body) == (200, {"removed": 1, "resting": 0})


def names(me) -> list[str]:
    return [s["name"] for s in sync(me)["stores"]]


def test_stores_can_be_reordered(me):
    ids = [s["id"] for s in sync(me)["stores"]]
    status, body = call("PUT", "/stores/order", {"ids": ids[::-1]}, me["token"])
    assert status == 200
    assert [s["id"] for s in body["stores"]] == ids[::-1]
    assert names(me) == ["Butcher", "Patel", "Costco"]


def test_a_late_reorder_ignores_deleted_stores_and_keeps_new_ones_last(me):
    ids = [store_id(me, n) for n in ("Butcher", "Costco", "Patel")]
    call("DELETE", f"/stores/{ids[1]}", token=me["token"])
    call("POST", "/stores", {"name": "BJs"}, me["token"])
    assert call("PUT", "/stores/order", {"ids": [*ids, ids[0]]}, me["token"])[0] == 200
    assert names(me) == ["Butcher", "Patel", "BJs"]


@pytest.mark.parametrize("ids", [None, "abc", [1], ["a"] * 101])
def test_a_bad_reorder_is_rejected(me, ids):
    assert call("PUT", "/stores/order", {"ids": ids}, me["token"])[0] == 400


def test_a_reorder_that_collides_with_another_write_is_retryable(me, monkeypatch):
    ids = [s["id"] for s in sync(me)["stores"]]
    monkeypatch.setattr("api.lists.transact", lambda *_: False)
    assert call("PUT", "/stores/order", {"ids": ids[::-1]}, me["token"])[0] == 503
    assert names(me) == ["Costco", "Patel", "Butcher"]


def test_a_rename_that_collides_with_a_reorder_is_retryable(me, monkeypatch):
    costco = store_id(me, "Costco")

    def conflict(*_, **__):
        raise ClientError({"Error": {"Code": "TransactionConflictException"}}, "UpdateItem")

    monkeypatch.setattr(handler.get_table(), "update_item", conflict)
    assert call("PATCH", f"/stores/{costco}", {"name": "BJs"}, me["token"])[0] == 503
