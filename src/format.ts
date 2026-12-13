/** Rendering helpers for the `/hinoki-usage` command. */

import type { HinokiUsage, UsageQuota } from "./usage.ts";

const COUNT_FORMAT = new Intl.NumberFormat("en-US");

export function formatCount(value: number): string {
	return COUNT_FORMAT.format(Math.round(value));
}

export function formatUsd(value: number): string {
	return `$${value.toFixed(2)}`;
}

function formatDuration(seconds: number | undefined): string | undefined {
	if (seconds === undefined || seconds <= 0) return undefined;
	const total = Math.round(seconds);
	if (total < 60) return `${total}s`;
	const minutes = Math.floor(total / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours}h`;
	return `${Math.floor(hours / 24)}d`;
}

function formatQuota(label: string, quota: UsageQuota | undefined): string | undefined {
	if (!quota) return undefined;
	const reset = formatDuration(quota.resetAfterSeconds);
	const resetText = reset ? ` (resets in ${reset})` : "";
	return `${label}: ${formatCount(quota.remaining)} of ${formatCount(quota.limit)} left${resetText}`;
}

function formatPercent(label: string, used: number | undefined, remaining: number | undefined): string | undefined {
	if (used === undefined && remaining === undefined) return undefined;
	const parts = [
		used === undefined ? undefined : `${formatCount(used)}% used`,
		remaining === undefined ? undefined : `${formatCount(remaining)}% left`,
	].filter(Boolean);
	return `${label}: ${parts.join(", ")}`;
}

/** Multi-line summary of a Hinoki usage snapshot. */
export function formatUsage(usage: HinokiUsage): string {
	const lines: string[] = ["Hinoki usage"];

	if (usage.creditsBalanceUsd !== undefined) {
		const currency = usage.currency ? ` ${usage.currency.toUpperCase()}` : "";
		lines.push(`  Credits: ${formatUsd(usage.creditsBalanceUsd)}${currency}`);
	}

	const requests = formatQuota("Requests", usage.requests);
	if (requests) lines.push(`  ${requests}`);

	for (const model of usage.models) {
		const label = model.name ?? model.model ?? "model";
		const reset = formatDuration(model.resetAfterSeconds);
		const resetText = reset ? `, resets in ${reset}` : "";
		lines.push(
			`  ${label}: ${formatCount(model.remaining)} of ${formatCount(model.limit)} tokens left${resetText}`,
		);
	}

	const subscription = usage.subscription;
	if (subscription) {
		const status = subscription.status ?? (subscription.active ? "active" : "inactive");
		const period = subscription.period ? ` ${subscription.period}` : "";
		lines.push(`  Subscription: ${status}${period}`);
		for (const line of [
			formatPercent("  Week", subscription.weekUsedPercent, subscription.weekRemainingPercent),
			formatPercent("  Period", subscription.usedPercent, subscription.remainingPercent),
		]) {
			if (line) lines.push(line);
		}
		if (subscription.resetsAt) lines.push(`  Resets at: ${subscription.resetsAt}`);
		if (subscription.limitReached) lines.push("  Limit reached: yes");
	}

	if (usage.pool) lines.push(`  Pool: ${usage.pool}`);

	if (lines.length === 1) {
		lines.push("  Hinoki returned no usage details for this account.");
	}
	return lines.join("\n");
}
