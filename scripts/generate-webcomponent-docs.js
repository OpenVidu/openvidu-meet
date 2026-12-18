const fs = require('fs');
const path = require('path');

/**
 * Generates documentation for the OpenVidu Meet WebComponent
 */
class WebComponentDocGenerator {
    constructor() {
        // Single source of truth for the embedding API: the documented enums in the
        // shared typings package (attributes.ts / commands.ts / events.ts).
        this.typingsPath = path.join(__dirname, '../meet-ce/typings/src/embedded');
        // Where payload type names (interfaces, enums) are resolved from.
        this.typingsRoot = path.join(__dirname, '../meet-ce/typings/src');
        // The custom element: its methods say which commands take their payload as one object.
        this.elementPath = path.join(__dirname, '../meet-ce/frontend/webcomponent/src/app/custom-element/wrapper.ts');
        this.typeIndex = null;
        // Identifiers left out of the tables (private or deprecated), reported at the end.
        this.excluded = [];
    }

    /**
     * Indexes the exported interfaces, the string enums, the `Exclude<>` aliases of those enums and the
     * unions of flat object types of the typings package by name, rendered inline
     * ("{ a?: false; b: string }" / "'x' | 'y'" / "({ type: 'a' } | { type: 'b'; c: string })"), and
     * each enum member by its qualified name ("Enum.MEMBER" / "'x'"). An interface carries the fields
     * of the interfaces it extends. One whose body still contains braces after comment stripping, or
     * that extends one of those, is not indexed: a reference to it must fail the generation rather
     * than render truncated.
     */
    getTypeIndex() {
        if (this.typeIndex) return this.typeIndex;

        this.typeIndex = new Map();
        this.interfaceFields = new Map();
        const interfaces = new Map();
        const exclusions = [];

        const fieldsOf = (body) =>
            [...body.matchAll(/(\w+\??)\s*:\s*({[^{}]*}|[^;\n]+)/g)].map(([, key, type]) => [
                key,
                type.replace(/\s+/g, ' ').replace(/;\s*}$/, ' }').trim()
            ]);

        for (const file of this.collectTypingsFiles(this.typingsRoot)) {
            const content = fs.readFileSync(file, 'utf8')
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/\/\/.*$/gm, '');

            for (const match of content.matchAll(/export interface (\w+)(?:\s+extends\s+([^{]+))?\s*{((?:[^{}]|{[^{}]*})*)}/g)) {
                const [, name, bases = '', body] = match;
                interfaces.set(name, {
                    bases: bases.split(',').map((base) => base.trim()).filter(Boolean),
                    fields: fieldsOf(body)
                });
            }

            for (const match of content.matchAll(/export type (\w+)\s*=\s*((?:\|\s*)?{[^{}]*}(?:\s*\|\s*{[^{}]*})*)\s*;/g)) {
                const [, name, body] = match;
                const members = [...body.matchAll(/{([^{}]*)}/g)].map(([, fields]) => this.objectType(fieldsOf(fields)));
                this.typeIndex.set(name, `(${members.join(' | ')})`);
            }

            for (const [, name, values] of content.matchAll(/export type (\w+)\s*=\s*('[^']*'(?:\s*\|\s*'[^']*')*)\s*;/g)) {
                this.typeIndex.set(name, values);
            }

            for (const match of content.matchAll(/export enum (\w+)\s*{([^}]*)}/g)) {
                const [, name, body] = match;
                const members = [...body.matchAll(/(\w+)\s*=\s*'([^']+)'/g)];

                for (const [, member, value] of members) this.typeIndex.set(`${name}.${member}`, `'${value}'`);

                if (members.length > 0) this.typeIndex.set(name, members.map(([, , value]) => `'${value}'`).join(' | '));
            }

            for (const match of content.matchAll(/export type (\w+)\s*=\s*Exclude<\s*(\w+)\s*,([^>]+)>/g)) {
                exclusions.push(match.slice(1));
            }
        }

        for (const name of interfaces.keys()) {
            const fields = this.resolveInterfaceFields(name, interfaces);

            if (fields && fields.length > 0) {
                this.interfaceFields.set(name, fields);
                this.typeIndex.set(name, this.objectType(fields));
            }
        }

        for (const [name, enumName, excluded] of exclusions) {
            const removed = new Set(excluded.split('|').map((member) => this.typeIndex.get(member.trim())));
            const values = (this.typeIndex.get(enumName) ?? '').split(' | ').filter((value) => value && !removed.has(value));

            if (values.length > 0) this.typeIndex.set(name, values.join(' | '));
        }

        return this.typeIndex;
    }

    /**
     * The `[name, type]` fields of an interface, those of the interfaces it extends first; a field it
     * redeclares keeps the place the base gave it. `undefined` when the interface or a base cannot be
     * read.
     */
    resolveInterfaceFields(name, interfaces) {
        const declared = interfaces.get(name);
        if (!declared) return undefined;

        const fields = new Map();

        for (const base of declared.bases) {
            const baseFields = this.resolveInterfaceFields(base, interfaces);
            if (!baseFields) return undefined;

            for (const [key, type] of baseFields) fields.set(key.replace('?', ''), [key, type]);
        }

        for (const [key, type] of declared.fields) fields.set(key.replace('?', ''), [key, type]);

        return [...fields.values()];
    }

    objectType(fields) {
        return `{ ${fields.map(([key, type]) => `${key}: ${type}`).join('; ')} }`;
    }

    collectTypingsFiles(dir) {
        return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) return this.collectTypingsFiles(fullPath);
            return entry.name.endsWith('.ts') ? [fullPath] : [];
        });
    }

    /**
     * Replaces every type name in `type` with its inline shape from the typings, recursively
     * (an interface may reference an enum), an `Omit<>` of an interface becoming its remaining
     * fields. A name that is neither a primitive nor resolvable aborts the generation: the published
     * reference must never show a type it does not define. Union pipes are escaped because every
     * rendering lands in a markdown table cell.
     */
    resolveTypeNames(type, context) {
        const PRIMITIVES = new Set([
            'string', 'number', 'boolean', 'true', 'false', 'void', 'null', 'undefined', 'any', 'unknown', 'object', 'File'
        ]);
        const index = this.getTypeIndex();
        const seen = new Set();
        let resolved = type
            .replace(/Omit<\s*(\w+)\s*,([^>]+)>/g, (omit, name, keys) => {
                const fields = this.interfaceFields.get(name);
                if (!fields) return omit;

                const omitted = new Set([...keys.matchAll(/'([^']+)'/g)].map(([, key]) => key));
                return this.objectType(fields.filter(([key]) => !omitted.has(key.replace('?', ''))));
            })
            .replace(/\b\w+\.\w+\b/g, (member) => index.get(member) ?? member);
        let expanded;

        do {
            expanded = new Set();
            resolved = resolved.replace(/\b[A-Za-z_]\w*\b/g, (name) => {
                if (PRIMITIVES.has(name) || seen.has(name) || !index.has(name)) return name;

                expanded.add(name);
                return index.get(name);
            });
            expanded.forEach((name) => seen.add(name));
        } while (expanded.size > 0);

        const unquoted = resolved.replace(/'[^']*'/g, '');
        const unresolved = [...new Set(
            [...unquoted.matchAll(/\b([A-Z]\w*)\b/g)].map((match) => match[1]).filter((name) => !PRIMITIVES.has(name))
        )];

        if (unresolved.length > 0) {
            throw new Error(
                `Cannot render '${context}': type name(s) ${unresolved.join(', ')} are not defined in the ` +
                'generated reference and could not be resolved from the typings sources'
            );
        }

        return resolved;
    }

    /**
     * Reads and parses a TypeScript file to extract enum documentation
     */
    parseEnumFile(filePath) {
        const content = fs.readFileSync(filePath, 'utf8');
        const lines = content.split('\n');

        const enums = [];
        let currentEnum = null;
        let currentItem = null;
        let inEnum = false;
        let inComment = false;
        let commentLines = [];

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();

            // Detect start of enum
            if (line.startsWith('export enum')) {
                inEnum = true;
                currentEnum = {
                    name: line.match(/export enum (\w+)/)[1],
                    items: []
                };
                continue;
            }

            // Detect end of enum
            if (inEnum && line === '}') {
                if (currentItem) {
                    currentEnum.items.push(currentItem);
                }
                enums.push(currentEnum);
                inEnum = false;
                currentEnum = null;
                currentItem = null;
                continue;
            }

            if (!inEnum) continue;

            // Handle multi-line comments
            if (line.startsWith('/**')) {
                commentLines = [];
                const singleLine = line.match(/^\/\*\*\s*(.*?)\s*\*\/$/);

                if (singleLine) {
                    if (singleLine[1]) commentLines.push(singleLine[1]);
                } else {
                    inComment = true;
                }

                continue;
            }

            if (inComment) {
                if (line.endsWith('*/')) {
                    inComment = false;
                    continue;
                }

                // Extract comment content
                const commentContent = line.replace(/^\*\s?/, '').trim();
                if (commentContent) {
                    commentLines.push(commentContent);
                }
                continue;
            }

            // Parse enum item
            if (line.includes('=') && !line.startsWith('//')) {
                // Save previous item if exists
                if (currentItem) {
                    currentEnum.items.push(currentItem);
                }

                const match = line.match(/(\w+)\s*=\s*'([^']+)'/);
                if (match) {
                    // Extract @required text if present
                    const requiredComment = commentLines.find(c => c.includes('@required'));
                    let requiredText = '';
                    if (requiredComment) {
                        const requiredMatch = requiredComment.match(/@required\s*(.*)/);
                        requiredText = requiredMatch ? requiredMatch[1].trim() : '';
                    }

                    // Extract @deprecated text if present (kept verbatim; getDeprecationDescription
                    // resolves the replacement from the alias map and only reads the removal version
                    // from this text, since that isn't recorded anywhere else machine-readable)
                    const deprecatedComment = commentLines.find(c => c.includes('@deprecated'));
                    const deprecatedText = deprecatedComment ? deprecatedComment.replace(/^@deprecated\s*/, '') : '';

                    // The permission a command is gated on, as EmbeddedCommandService.run() checks it
                    const permissionComment = commentLines.find(c => c.includes('@permission'));
                    const permissionMatch = permissionComment ? permissionComment.match(/@permission\s+(\w+)/) : null;

                    currentItem = {
                        name: match[1],
                        value: match[2],
                        description: commentLines.filter(line => !line.includes('@')).join(' '),
                        isPrivate: commentLines.some(c => c.includes('@private')),
                        isDeprecated: commentLines.some(c => c.includes('@deprecated')),
                        deprecatedText: deprecatedText,
                        permission: permissionMatch ? permissionMatch[1] : null,
                        isPrejoin: commentLines.some(c => c.includes('@prejoin')),
                        isRequired: commentLines.some(c => c.includes('@required')),
                        requiredText: requiredText
                    };
                    commentLines = [];
                }
            }
        }

        return enums;
    }

    /**
     * Extracts payload information from interface definitions
     */
    extractPayloads(filePath) {
        const content = fs.readFileSync(filePath, 'utf8');
        const payloads = {};

        // Find the payload interface
        const interfaceMatch = content.match(/export interface \w+Payloads\s*{([\s\S]*?)^}/m);
        if (!interfaceMatch) return payloads;

        const interfaceContent = interfaceMatch[1];
        const lines = interfaceContent.split('\n');

        let currentKey = null;
        let inComment = false;
        let commentLines = [];

        for (const line of lines) {
            const trimmed = line.trim();

            if (trimmed.startsWith('/**')) {
                inComment = true;
                commentLines = [];
                continue;
            }

            if (inComment) {
                if (trimmed.endsWith('*/')) {
                    inComment = false;
                    continue;
                }

                const commentContent = trimmed.replace(/^\*\s?/, '').trim();
                if (commentContent && !commentContent.includes('@')) {
                    commentLines.push(commentContent);
                }
                continue;
            }

            // Parse payload property - looking for patterns like [EmbeddedEvent.JOIN]: {
            const propMatch = trimmed.match(/\[\w+\.(\w+)\]:\s*({[\s\S]*?}|[^,;]+)[,;]?/);
            if (propMatch) {
                const enumValue = propMatch[1];
                let type = propMatch[2].trim();

                // If it's a multi-line object, we need to collect the full definition
                if (type.startsWith('{') && !type.endsWith('}')) {
                    // Find the closing brace
                    let braceCount = 1;
                    let i = lines.indexOf(line) + 1;
                    while (i < lines.length && braceCount > 0) {
                        const nextLine = lines[i].trim();
                        type += '\n' + nextLine;
                        for (const char of nextLine) {
                            if (char === '{') braceCount++;
                            if (char === '}') braceCount--;
                        }
                        i++;
                    }
                }

                payloads[enumValue] = {
                    type: type.replace(/[,;]$/, ''), // Remove trailing comma or semicolon
                    description: commentLines.join(' ')
                };
                commentLines = [];
            }
        }

        return payloads;
    }

    /**
     * Generates markdown table for events (public events, deprecated aliases included and marked)
     */
    generateEventsTable() {
        const enums = this.parseEnumFile(path.join(this.typingsPath, 'events.ts'));
        const payloads = this.extractPayloads(path.join(this.typingsPath, 'events.ts'));
        const aliasMap = this.parseAliasMap(path.join(this.typingsPath, 'events.ts'));

        const eventEnum = enums.find(e => e.name === 'EmbeddedEventName');
        if (!eventEnum) return '';

        let markdown = '| Event | Description | Payload |\n';
        markdown += '|-------|-------------|------------|\n';

        for (const item of eventEnum.items) {
            if (!this.isPublic(item, 'event')) continue;

            // A deprecated alias carries the same payload as its canonical event (guaranteed by the
            // typings themselves), so read it from there instead of the alias's own indexed-access type.
            const canonicalName = item.isDeprecated ? aliasMap[item.name] : undefined;
            const payload = payloads[canonicalName || item.name];
            const payloadInfo = payload ? this.formatPayload(payload.type) : '-';

            const description = item.isDeprecated
                ? this.getDeprecationDescription(item, aliasMap, eventEnum.items)
                : (item.description || 'No description available');

            markdown += `| \`${item.value}\` | ${description} | ${payloadInfo} |\n`;
        }

        return markdown;
    }

    /**
     * Generates markdown table for commands/methods (public commands, deprecated aliases included
     * and marked)
     */
    generateCommandsTable() {
        const enums = this.parseEnumFile(path.join(this.typingsPath, 'commands.ts'));
        const payloads = this.extractPayloads(path.join(this.typingsPath, 'commands.ts'));
        const aliasMap = this.parseAliasMap(path.join(this.typingsPath, 'commands.ts'));
        const element = fs.readFileSync(this.elementPath, 'utf8');
        const objectCommands = new Set(
            [...element.matchAll(/EmbeddedCommandPayloadFor<EmbeddedCommandName\.(\w+)>/g)].map(([, name]) => name)
        );

        const commandEnum = enums.find(e => e.name === 'EmbeddedCommandName');
        if (!commandEnum) return '';

        let markdown = this.generateResultIntro(enums.find(e => e.name === 'EmbeddedCommandErrorCode'));
        markdown += '| Method | Description | Permission | Restriction |\n';
        markdown += '|--------|-------------|------------|-------------|\n';

        for (const item of commandEnum.items) {
            if (!this.isPublic(item, 'command')) continue;

            // A deprecated alias carries the same payload as its canonical command (guaranteed by the
            // typings themselves), so read it from there instead of the alias's own indexed-access type.
            const canonicalName = item.isDeprecated ? aliasMap[item.name] : undefined;
            const payload = payloads[canonicalName || item.name];

            const signature = this.generateSignature(item.value, payload, objectCommands.has(item.name));

            const permission = this.getPermission(item);

            const restriction = this.getRestriction(item);

            const description = item.isDeprecated
                ? this.getDeprecationDescription(item, aliasMap, commandEnum.items)
                : (item.description || 'No description available');

            markdown += `| ${signature} | ${description} | ${permission} | ${restriction} |\n`;
        }

        return markdown;
    }

    /**
     * The text above the commands table: every method returns a promise that always resolves with an
     * `EmbeddedCommandResult`, and the codes of a failure, read from `EmbeddedCommandErrorCode`.
     */
    generateResultIntro(errorCodeEnum) {
        if (!errorCodeEnum) throw new Error('EmbeddedCommandErrorCode is not defined in commands.ts');

        const codes = errorCodeEnum.items.map(item => `| \`${item.value}\` | ${item.description} |`).join('\n');

        return (
            'Every method returns `Promise<EmbeddedCommandResult>`, which always resolves and never rejects: ' +
            '`{ success: true }` when the command is done, or `{ success: false, error: { code, message } }` ' +
            'when it is not. `error.message` is a text for developers, with no compatibility promise. ' +
            'The promise settles once the action is done in the browser, without waiting for anything to be ' +
            'stored. A host that ignores the result keeps working. Commands posted to an iframe get no reply.\n\n' +
            '| Error code | Meaning |\n' +
            '|------------|---------|\n' +
            `${codes}\n\n`
        );
    }

    /**
     * Builds the method signature from the command string itself, which is the name the
     * webcomponent exposes and the name an iframe host posts, so the table cannot state two
     * different names for one command. Each parameter carries its type, and a long signature
     * puts one parameter per line (an object type one member per line), so the code block never
     * grows wider than its longest parameter. A payload declared as a named options type is the
     * command's one optional argument, `options`, and one the element's method takes whole its one
     * required argument. Returned as a code block for the table cell.
     */
    generateSignature(methodName, payload, takesObject) {
        const fields = !payload || payload.type === 'void'
            ? []
            : takesObject
                ? [['options', this.resolveTypeNames(payload.type, methodName)]]
                : payload.type.includes('{')
                    ? this.parseFields(payload.type).map(([key, value]) => [key, this.resolveTypeNames(value, key)])
                    : [['options?', this.resolveTypeNames(payload.type, methodName)]];
        const oneLine = `${methodName}(${fields.map(([key, type]) => `${key}: ${type}`).join(', ')})`;
        let lines = [oneLine];

        if (oneLine.length > 42) {
            const parameters = fields.flatMap(([key, type], index) =>
                this.fieldLines(key, type, 1, index < fields.length - 1 ? ',' : '')
            );
            lines = [`${methodName}(`, ...parameters, ')'];
        }

        return this.codeBlock(lines);
    }

    /**
     * Splits an object type into its `[name, type]` fields, comments removed.
     */
    parseFields(type) {
        const body = type
            .replace(/\/\*[\s\S]*?\*\//g, '') // Remove /* */ comments
            .replace(/\/\/.*$/gm, '') // Remove // comments
            .trim()
            .replace(/^{([\s\S]*)}$/, '$1');

        return this.splitTopLevel(body, ';')
            .map(prop => [prop.slice(0, prop.indexOf(':')).trim(), prop.slice(prop.indexOf(':') + 1).trim()])
            .filter(([key, value]) => key && value);
    }

    /**
     * Splits a type at each `separator` outside its braces and brackets, so an object nested in a
     * field or in a union stays whole.
     */
    splitTopLevel(type, separator) {
        const parts = [];
        let depth = 0;
        let start = 0;

        for (let i = 0; i < type.length; i++) {
            if ('{[('.includes(type[i])) depth++;
            else if ('}])'.includes(type[i])) depth--;
            else if (depth === 0 && type[i] === separator) {
                parts.push(type.slice(start, i));
                start = i + 1;
            }
        }

        return [...parts, type.slice(start)].map((part) => part.trim()).filter(Boolean);
    }

    /**
     * The permission the local participant needs for a command to run. It is the permission itself
     * that is checked, never the role holding it, so a speaker granted `participantMute` may mute.
     */
    getPermission(item) {
        return item.permission ? `\`${item.permission}\`` : 'None';
    }

    /**
     * What a command requires to be accepted. A `@prejoin` command is accepted earlier than the
     * rest, but not unrestricted: outside those two phases it is rejected like any other.
     */
    getRestriction(item) {
        return item.isPrejoin
            ? 'Requires the prejoin screen or an ongoing meeting'
            : 'Requires having joined the meeting';
    }

    /**
     * Decides whether an enum member reaches the public documentation. Only `@private` members
     * (internal implementation details) are excluded; `@deprecated` members are documented too,
     * marked with a badge by `getDeprecationDescription` — a host still calling one needs to find
     * it in the reference. Exclusions are reported on stdout so a stray `@private` is visible.
     */
    isPublic(item, kind) {
        if (item.isPrivate) {
            this.excluded.push(`${kind} \`${item.value}\` (private)`);
            return false;
        }

        return true;
    }

    /**
     * Parses an alias map declared as `export const X_ALIASES = { [Enum.DEPRECATED]: Enum.CANONICAL,
     * ... } as const ...` into a plain `{ DEPRECATED: CANONICAL }` object keyed by enum member name
     * (not by its string value). Returns `{}` when the file declares no such map (e.g. attributes.ts).
     */
    parseAliasMap(filePath) {
        const content = fs.readFileSync(filePath, 'utf8');
        const match = content.match(/export const \w+_ALIASES\s*=\s*{([\s\S]*?)}\s*as const/);
        if (!match) return {};

        const aliasMap = {};
        for (const pair of match[1].matchAll(/\[\w+\.(\w+)\]:\s*\w+\.(\w+)/g)) {
            aliasMap[pair[1]] = pair[2];
        }
        return aliasMap;
    }

    /**
     * Strips TypeDoc `{@link ...}` references out of a comment, since they render as literal
     * braces in a plain markdown table. A lone reference in its own parenthetical (the pattern
     * every current `@deprecated` comment uses) is dropped entirely; any other one falls back to
     * just the name it points at.
     */
    stripTypedocLinks(text) {
        return text
            .replace(/\(\{@link[^}]*\}\)/g, '')
            .replace(/\{@link\s+([^}|\s]+)[^}]*\}/g, '$1')
            .replace(/\s{2,}/g, ' ')
            .trim();
    }

    /**
     * Description shown for a deprecated table row: a badge plus a replacement note. The canonical
     * name is read from the alias map — the same map the runtime uses to redirect a deprecated call
     * — rather than parsed out of the `@deprecated` prose, so it can never point at a stale name.
     * Only the removal version comes from that prose, since it isn't recorded anywhere else
     * machine-readable. The functional description itself is not repeated: it is right there on the
     * canonical row this one points to.
     */
    getDeprecationDescription(item, aliasMap, siblingItems) {
        const canonicalName = aliasMap[item.name];
        const canonicalItem = canonicalName && siblingItems.find(i => i.name === canonicalName);

        let note;
        if (canonicalItem) {
            const removedMatch = item.deprecatedText.match(/Removed in (\d+(?:\.\d+)*)/i);
            note = `Renamed to \`${canonicalItem.value}\`.` + (removedMatch ? ` Removed in ${removedMatch[1]}.` : '');
        } else {
            note = this.stripTypedocLinks(item.deprecatedText) || 'Deprecated.';
        }

        return `**Deprecated**{ .openvidu-tag .openvidu-deprecated-tag } ${note}`;
    }

    /**
     * Generates markdown table for attributes/properties (deprecated aliases included and marked,
     * same as the events and commands tables — none exist today, but the table supports one)
     */
    generateAttributesTable() {
        const propertyEnums = this.parseEnumFile(path.join(this.typingsPath, 'attributes.ts'));
        const propertyEnum = propertyEnums.find(e => e.name === 'EmbeddedAttribute');
        const aliasMap = this.parseAliasMap(path.join(this.typingsPath, 'attributes.ts'));

        let markdown = '| Attribute | Description | Required |\n';
        markdown += '|-----------|-------------|----------|\n';

        // Add attributes from the properties enum only
        if (propertyEnum) {
            for (const item of propertyEnum.items) {
                if (!this.isPublic(item, 'attribute')) continue;

                // Format required column with additional text if present
                let requiredColumn = 'No';
                if (item.isRequired) {
                    requiredColumn = item.requiredText ? `Yes (${item.requiredText})` : 'Yes';
                }

                // Use description from JSDoc comments, fallback to hardcoded if not available
                const description = item.isDeprecated
                    ? this.getDeprecationDescription(item, aliasMap, propertyEnum.items)
                    : (item.description || this.getDescriptionForAttribute(item.value));

                markdown += `| \`${item.value}\` | ${description} | ${requiredColumn} |\n`;
            }
        }

        return markdown;
    }

    /**
     * Inline code for a table cell, written with backticks. A literal `|` would split the cell and
     * an escaped one shows its backslash inside a markdown code span, so text holding a pipe is
     * written as HTML with the characters that matter escaped as entities.
     */
    inlineCode(text) {
        if (!text.includes('|')) {
            return `\`${text}\``;
        }

        return `<code>${this.escapeHtml(text)}</code>`;
    }

    /**
     * Escapes the characters of a table cell that HTML or the table itself would take for syntax.
     */
    escapeHtml(text) {
        return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '&#124;');
    }

    /**
     * Formats the payload type of an event for its table cell: one `name`: `type` per line. Plain
     * inline code, not a preformatted block, so a long union wraps with the cell instead of
     * widening the whole table.
     */
    formatPayload(type) {
        if (type === 'void' || type === '{}') {
            return 'None';
        }

        const resolved = type.includes('{') ? type : this.resolveTypeNames(type, type);

        if (resolved.startsWith('{')) {
            const fields = this.parseFields(resolved).flatMap(([key, value]) =>
                this.fieldLines(key, this.resolveTypeNames(value, key), 1, ';')
            );

            return this.codeBlock(fields.length > 0 ? ['{', ...fields, '}'] : ['object']);
        }

        return this.inlineCode(resolved);
    }

    /**
     * Lays one `name: type` field out in lines: an object type one member per line, a long union one
     * member per line after a `|`, anything else on its own line. `ending` closes the field.
     */
    fieldLines(name, type, depth, ending) {
        const pad = '    '.repeat(depth);
        const alternatives = this.splitTopLevel(type, '|');

        if (alternatives.length === 1 && type.startsWith('{')) {
            const close = type.slice(type.lastIndexOf('}') + 1);
            return [`${pad}${name}: {`, ...this.memberLines(type, depth + 1), `${pad}}${close}${ending}`];
        }

        if (alternatives.length > 1 && (type.includes('{') || `${pad}${name}: ${type}${ending}`.length > 40)) {
            const lines = alternatives.flatMap((alternative) => alternative.startsWith('{')
                ? [`${pad}    | {`, ...this.memberLines(alternative, depth + 2), `${pad}    }`]
                : [`${pad}    | ${alternative}`]);
            lines[lines.length - 1] += ending;
            return [`${pad}${name}:`, ...lines];
        }

        return [`${pad}${name}: ${type}${ending}`];
    }

    /**
     * The lines of the members of an object type, which may close with `[]` for an array of them.
     */
    memberLines(type, depth) {
        const object = type.slice(0, type.lastIndexOf('}') + 1);
        return this.parseFields(object).flatMap(([key, value]) => this.fieldLines(key, value, depth, ';'));
    }

    /**
     * A code block for a table cell: one line per entry, indentation kept.
     */
    codeBlock(lines) {
        return `<pre><code>${lines.map(line => this.escapeHtml(line)).join('<br>')}</code></pre>`;
    }

    /**
     * Gets description for an attribute
     */
    getDescriptionForAttribute(attributeName) {
        const descriptions = {
            'room-id': 'Unique identifier for the meeting room',
            'participant-name': 'Display name for the local participant',
            'leave-redirect-url': 'URL to redirect to when leaving the meeting'
        };
        return descriptions[attributeName] || 'No description available';
    }

    /**
     * Generates separate documentation files following the openvidu.io shared snippets
     * convention: a "webcomponent" folder containing events.md, commands.md and attributes.md
     * (matching openvidu.io's shared/meet/webcomponent/)
     */
    generateSeparateDocuments(outputDir = './docs') {
        // Ensure output directory exists
        const webcomponentDir = path.join(outputDir, 'webcomponent');
        if (!fs.existsSync(webcomponentDir)) {
            fs.mkdirSync(webcomponentDir, { recursive: true });
        }

        // Header comment for all generated files
        const headerComment = `<!-- This file is auto-generated. Do not edit manually. -->\n<!-- Generated by openvidu-meet/scripts/generate-webcomponent-docs.js -->\n\n`;

        const eventsTable = this.generateEventsTable();
        const commandsTable = this.generateCommandsTable();
        const attributesTable = this.generateAttributesTable();

        // Write separate files with header comments
        const eventsPath = path.join(webcomponentDir, 'events.md');
        const commandsPath = path.join(webcomponentDir, 'commands.md');
        const attributesPath = path.join(webcomponentDir, 'attributes.md');

        fs.writeFileSync(eventsPath, headerComment + eventsTable, 'utf8');
        fs.writeFileSync(commandsPath, headerComment + commandsTable, 'utf8');
        fs.writeFileSync(attributesPath, headerComment + attributesTable, 'utf8');

        return {
            events: eventsPath,
            commands: commandsPath,
            attributes: attributesPath
        };
    }

    /**
     * Saves the generated documentation to separate files
     */
    saveDocumentation(outputDir = './docs') {
        const files = this.generateSeparateDocuments(outputDir);

        console.log('✅ Documentation generated successfully:');
        console.log(`📄 Events: ${files.events}`);
        console.log(`🔧 Commands: ${files.commands}`);
        console.log(`⚙️ Attributes: ${files.attributes}`);

        // Display summary
        console.log('\n📊 Documentation Summary:');
        console.log('- Only public/non-private elements included');
        console.log('- Deprecated aliases included in the tables, marked with a "Deprecated" badge');
        console.log('- Three separate markdown files generated');
        console.log('- Tables, with the result every command returns above the commands table');

        if (this.excluded.length > 0) {
            console.log(`\n🚫 Excluded from the tables (${this.excluded.length}):`);
            for (const entry of this.excluded) {
                console.log(`   - ${entry}`);
            }
        }
    }
}

// Main execution
if (require.main === module) {
    const generator = new WebComponentDocGenerator();

    // Parse command line arguments
    const args = process.argv.slice(2);
    const outputDir = args[0] || './docs';

    try {
        generator.saveDocumentation(outputDir);
    } catch (error) {
        console.error('❌ Error generating documentation:', error.message);
        console.error('Stack trace:', error.stack);
        process.exit(1);
    }
}

module.exports = WebComponentDocGenerator;
