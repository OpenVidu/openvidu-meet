import { WAITING_PARTICIPANT_SCRIPT_PRELUDE } from './prelude.script.js';

/**
 * Records a pass of the sweep and answers the Redis time, the previous pass, the last gap the sweep saw
 * and the waits unseen for too long, as `<roomId>:<waitId>`; `null`, recording nothing, when the previous
 * pass is more recent than the minimum gap between passes, which makes it the pass of another replica
 * firing the same task. A pass later than the maximum gap after the previous one records itself as the last gap.
 * ARGV: how long a wait may go unseen, the minimum and the maximum gap between passes.
 */
export const SWEEP_SCRIPT = `${WAITING_PARTICIPANT_SCRIPT_PRELUDE}
local unseen_for, min_pass_gap, max_pass_gap = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local sweep_key = prefix .. '_sweep'
local last_run, gap_at = unpack(redis.call('HMGET', sweep_key, 'lastRun', 'gapAt'))
last_run, gap_at = tonumber(last_run), tonumber(gap_at)
if last_run and now >= last_run and now - last_run < min_pass_gap then
	return 'null'
end
redis.call('HSET', sweep_key, 'lastRun', ms(now))
if last_run and now - last_run > max_pass_gap then
	gap_at = now
	redis.call('HSET', sweep_key, 'gapAt', ms(now))
end
return cjson.encode({
	now = now,
	lastRun = last_run,
	gapAt = gap_at,
	due = redis.call('ZRANGEBYSCORE', seen_key, '-inf', ms(now - unseen_for))
})
`;
