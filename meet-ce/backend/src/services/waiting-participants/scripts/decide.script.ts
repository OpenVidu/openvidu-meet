import { WAITING_PARTICIPANT_SCRIPT_PRELUDE } from './prelude.script.js';

/**
 * Rejects the named waiting participants, or admits the named ones or everyone waiting, all of them or nobody.
 * An admission fits the room's capacity, from which the admitted entries not joined yet take their places.
 * Answers those decided on and the names that do not wait. ARGV: room id, `admit` or `reject`, capacity
 * (empty for none), then the identities, none for everyone waiting.
 */
export const DECIDE_SCRIPT = `${WAITING_PARTICIPANT_SCRIPT_PRELUDE}
local room_id, decision, capacity = ARGV[3], ARGV[4], tonumber(ARGV[5])
local everyone = #ARGV < 6
local named = {}
for index = 6, #ARGV do
	named[ARGV[index]] = true
end
local entries = entries_of(room_id)
local chosen = {}

for _, entry in ipairs(entries) do
	if entry.status == 'waiting' and (everyone or named[entry.participantIdentity]) then
		chosen[#chosen + 1] = entry
		named[entry.participantIdentity] = nil
	end
end

local not_waiting = {}
for identity in pairs(named) do
	not_waiting[#not_waiting + 1] = identity
end

if decision == 'admit' and capacity then
	local free = capacity
	for _, entry in ipairs(entries) do
		if entry.status == 'admitted' then
			free = free - 1
		end
	end
	if #chosen > math.max(free, 0) then
		return cjson.encode({ noPlaces = true })
	end
end

for _, entry in ipairs(chosen) do
	if decision == 'admit' then
		entry.status = 'admitted'
		save(room_id, entry)
		redis.call('ZADD', seen_key, ms(now), seen_member(room_id, entry.waitId))
	else
		finish(room_id, entry, 'rejected')
	end
end
return cjson.encode({ decided = chosen, notWaiting = not_waiting })
`;
