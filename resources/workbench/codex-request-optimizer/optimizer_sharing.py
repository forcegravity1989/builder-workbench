"""Monica's control adapter for the pinned LAN sharing implementation."""

from sharing_resume import remember


def sharing_control(server, action):
    quota, egress = server.sharing, server.egress
    operation = action["action"]
    link = None
    with server.provider_guard:
        if server.upgrade_draining or not server.snapshot()["enabled"]:
            raise ValueError("optimizer unavailable")
        if operation == "read":
            quota.refresh_peers()
        elif operation == "forget":
            quota.delete_credential(action["id"])
        elif operation == "copy":
            row = next((entry for entry in quota.vault.rows()
                        if entry["id"] == action["id"] and entry["direction"] == "out"
                        and not entry.get("internal")), None)
            if row is None or not row["enabled"] or row["expired"]:
                raise ValueError("credential unavailable")
            controller = quota if row["kind"] == "quota" else egress
            controller.ensure_service()
            link = controller.credential_link(row["id"])
        else:
            kind = action["kind"]
            if kind not in {"quota", "exit"}:
                raise ValueError("invalid kind")
            if operation == "issue":
                if kind == "quota":
                    link = quota.issue(label=action["label"], budget=action["budget"])["link"]
                else:
                    link = egress.issue(label=action["label"])["link"]
            elif operation == "use":
                peer = action.get("link")
                identifier = action.get("id")
                if bool(peer) == bool(identifier):
                    raise ValueError("expected one credential")
                if kind == "quota":
                    quota.connect(peer, label=action.get("label", ""), identifier=identifier)
                else:
                    egress.select("peer", peer, label=action.get("label", ""), identifier=identifier)
            elif operation == "local":
                if kind == "quota":
                    quota.disconnect()
                else:
                    egress.select("local")
            else:
                raise ValueError("invalid action")

        state = quota.status()
        exit_state = state["egress"]
        active = {"quota": state["client"].get("active_id"), "exit": exit_state["selection"]["active_id"]}
        hosting = {"quota": state["host"]["active"], "exit": exit_state["host"]["active"]}
        if operation != "read":
            remember(server, action, active, state["credentials"])
        for kind in server.sharing_errors:
            saved = server.settings.get("monica_sharing")
            active[kind] = saved.get(kind) if isinstance(saved, dict) else None
        rows = []
        for row in state["credentials"]:
            if row.get("internal"):
                continue
            incoming = row["direction"] == "in"
            usage = row.get("snapshot", {}) if incoming else row
            # The community implementation only refreshes the selected links.
            if incoming and row["id"] != active[row["kind"]]:
                available = None
            else:
                available = row.get("online") if incoming else bool(row["enabled"] and hosting[row["kind"]])
                if (incoming and row["kind"] in server.sharing_errors) or usage.get("expired") or usage.get("exhausted"):
                    available = False
            rows.append({
                "id": row["id"], "kind": row["kind"], "direction": row["direction"], "label": row["label"],
                "available": available, "budget": dollars(usage, "budget_nanos") if row["kind"] == "quota" else None,
                "used": dollars(usage, "period_cost_nanos") if row["kind"] == "quota" else None,
                "requests": usage.get("totals", {}).get("requests"),
            })
        return {"active": active, "credentials": rows, "link": link}


def dollars(usage, key):
    value = usage.get(key)
    return value / 1_000_000_000 if value is not None else None
