import { Clipboard } from '@angular/cdk/clipboard';
import { DatePipe } from '@angular/common';
import { Component, computed, DestroyRef, effect, inject, input, OnInit, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterModule } from '@angular/router';
import {
	MEET_ROOM_SORT_FIELDS,
	MeetRoom,
	MeetRoomSortField,
	MeetRoomStatus,
	MeetUserRole,
	SortOrder,
	TextMatchMode
} from '@openvidu-meet/typings';
import { merge } from 'rxjs';
import { ListFilterControls } from '../../../../shared/models/list-filter-controls';
import { ListSelection } from '../../../../shared/models/list-selection';
import { ListUrlParams } from '../../../../shared/models/list-url-state';
import { RowLinkDirective } from '../../../../shared/directives/row-link.directive';
import { SelectionBarComponent } from '../../../../shared/components/selection-bar/selection-bar.component';
import { SkeletonRowsComponent } from '../../../../shared/components/skeleton-rows/skeleton-rows.component';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { NotificationService } from '../../../../shared/services/notification.service';
import { RoomUiUtils } from '../../utils/ui';
import { RoomsMaterialSymbol } from '../../icons/rooms-material-symbols';

export interface RoomTableAction {
	rooms: MeetRoom[];
	action: 'create' | 'access' | 'edit' | 'shareLink' | 'reopen' | 'close' | 'delete' | 'bulkDelete';
}

export interface RoomTableFilter {
	nameFilter: string;
	/** Match mode applied to the room name search. Defaults to 'prefix'. */
	nameMatchMode: TextMatchMode;
	/** Whether room name matching ignores case. Defaults to false. */
	nameCaseInsensitive: boolean;
	statusFilter: MeetRoomStatus | '';
	sortField: MeetRoomSortField;
	sortOrder: SortOrder;
	/** ADMIN only: filter by owner userId */
	ownerFilter: string;
	/** ADMIN only: filter by member userId */
	memberFilter: string;
	/** ROOM_MANAGER only: include only owned rooms in results */
	showOwnedRooms: boolean;
	/** ROOM_MANAGER/ROOM_MEMBER: include only rooms the user is a member of */
	showMemberRooms: boolean;
	/** All roles: include rooms accessible to all users */
	showUserAccessRooms: boolean;
}

export const ROOM_FILTER_DEFAULTS: RoomTableFilter = {
	nameFilter: '',
	nameMatchMode: TextMatchMode.PREFIX,
	nameCaseInsensitive: false,
	statusFilter: '',
	sortField: 'creationDate',
	sortOrder: SortOrder.DESC,
	ownerFilter: '',
	memberFilter: '',
	showOwnedRooms: false,
	showMemberRooms: false,
	showUserAccessRooms: false
};

export const ROOM_FILTER_URL_PARAMS: ListUrlParams<RoomTableFilter> = {
	nameFilter: { param: 'q' },
	nameMatchMode: { param: 'match', allowed: Object.values(TextMatchMode) },
	nameCaseInsensitive: { param: 'ignoreCase' },
	statusFilter: { param: 'status', allowed: ['', ...Object.values(MeetRoomStatus)] },
	sortField: { param: 'sort', allowed: MEET_ROOM_SORT_FIELDS },
	sortOrder: { param: 'order', allowed: Object.values(SortOrder) },
	ownerFilter: { param: 'owner' },
	memberFilter: { param: 'member' },
	showOwnedRooms: { param: 'owned' },
	showMemberRooms: { param: 'memberOf' },
	showUserAccessRooms: { param: 'userAccess' }
};

/**
 * Reusable component for displaying a list of rooms with filtering, selection, and bulk operations.
 *
 * Features:
 * - Display rooms in a Material Design table
 * - Filter by room name and status
 * - Multi-selection for bulk operations
 * - Individual room actions (open, edit, copy links, view recordings, delete)
 * - Responsive design with mobile optimization
 * - Status-based styling using design tokens
 *
 * @example
 * ```html
 * <ov-rooms-lists
 *   [rooms]="rooms"
 *   [loading]="isLoading"
 *   [showFilters]="true"
 *   [showSelection]="true"
 *   (roomAction)="handleRoomAction($event)"
 *   (filterChange)="handleFilterChange($event)"
 *   (refresh)="refreshRooms()">
 * </ov-rooms-lists>
 * ```
 */

@Component({
	selector: 'ov-rooms-lists',
	imports: [
		ReactiveFormsModule,
		RouterModule,
		RowLinkDirective,
		MatTableModule,
		MatCheckboxModule,
		MatButtonModule,
		MatIconModule,
		MatFormFieldModule,
		MatInputModule,
		MatSelectModule,
		MatMenuModule,
		MatTooltipModule,
		MatToolbarModule,
		MatDividerModule,
		MatSortModule,
		DatePipe,
		SelectionBarComponent,
		SkeletonRowsComponent,
		TranslatePipe
	],
	templateUrl: './rooms-lists.component.html',
	styleUrl: './rooms-lists.component.scss',
	host: {
		'[class.has-selections]': 'selection.count() > 0'
	}
})
export class RoomsListsComponent implements OnInit {
	private destroyRef = inject(DestroyRef);
	private readonly translateService = inject(TranslateService);
	private readonly clipboard = inject(Clipboard);
	private readonly notificationService = inject(NotificationService);

	rooms = input<MeetRoom[]>([]);
	showSearchBox = input(true);
	showFilters = input(true);
	showSelection = input(true);
	canSelectRooms = computed(() => !!this.currentUserRole() && this.currentUserRole() !== MeetUserRole.ROOM_MEMBER);
	showLoadMore = input(false);
	loading = input(false);
	currentUserId = input<string>('');
	currentUserRole = input<MeetUserRole | undefined>(undefined);
	canViewUserProfiles = computed(
		() => !!this.currentUserRole() && this.currentUserRole() !== MeetUserRole.ROOM_MEMBER
	);
	initialFilters = input<RoomTableFilter>(ROOM_FILTER_DEFAULTS);

	private readonly applyInitialFilters = effect(() => this.applyFilters(this.initialFilters()));

	// Output events
	roomAction = output<RoomTableAction>();
	filterChange = output<RoomTableFilter>();
	loadMore = output<RoomTableFilter>();
	refresh = output<RoomTableFilter>();

	// Filter controls
	filtersForm = new FormGroup({
		nameFilter: new FormControl<string>('', { nonNullable: true }),
		nameMatchMode: new FormControl<TextMatchMode>(TextMatchMode.PREFIX, { nonNullable: true }),
		nameCaseInsensitive: new FormControl<boolean>(false, { nonNullable: true }),
		statusFilter: new FormControl<MeetRoomStatus | ''>('', { nonNullable: true }),
		ownerFilter: new FormControl<string>('', { nonNullable: true }),
		memberFilter: new FormControl<string>('', { nonNullable: true }),
		showOwnedRooms: new FormControl<boolean>(false, { nonNullable: true }),
		showMemberRooms: new FormControl<boolean>(false, { nonNullable: true }),
		showUserAccessRooms: new FormControl<boolean>(false, { nonNullable: true })
	});

	filterControls = new ListFilterControls(this.filtersForm);

	get controls() {
		return this.filtersForm.controls;
	}

	// Pending form snapshot — reflects what's in the input fields right now.
	// Drives transient UI cues (clear-X visibility, search-modifier active states).
	protected filterState = signal(this.filtersForm.getRawValue());

	// Applied filter snapshot — reflects what's actually filtering the table.
	// Updated only when emitFilterChange() fires, so free-text fields that
	// require Enter/click don't make chips appear before the search is applied.
	protected appliedFilterState = signal(this.filtersForm.getRawValue());

	// Match mode and case-insensitivity are search modifiers, not counted as active filters.
	// Reads the applied snapshot so pending free-text input doesn't count as "active".
	hasActiveFilters = computed(() => {
		const f = this.appliedFilterState();
		return !!(
			f.nameFilter ||
			f.statusFilter ||
			f.ownerFilter ||
			f.memberFilter ||
			f.showOwnedRooms ||
			f.showMemberRooms ||
			f.showUserAccessRooms
		);
	});

	// Whether the inline filter panel is expanded
	showFilterPanel = signal(false);

	// Sort state
	currentSortField = signal<MeetRoomSortField>('creationDate');
	currentSortOrder = signal<SortOrder>(SortOrder.DESC);

	showEmptyFilterMessage = computed(() => this.rooms().length === 0 && this.hasActiveFilters());

	selection = new ListSelection({
		items: this.rooms,
		idOf: (room) => room.roomId,
		canSelect: (room) => this.canSelectRoom(room)
	});

	// Table configuration
	displayedColumns = computed(() => {
		const columns = ['roomName', 'owner', 'status', 'creationDate', 'autoDeletionDate', 'actions'];
		return this.showSelection() ? ['select', ...columns] : columns;
	});

	// Status options
	statusOptions = [
		{ value: '', label: 'ROOMS.LIST.STATUS_ALL' },
		{ value: MeetRoomStatus.OPEN, label: 'ROOMS.LIST.STATUS_OPEN' },
		{ value: MeetRoomStatus.ACTIVE_MEETING, label: 'ROOMS.LIST.STATUS_ACTIVE_MEETING' },
		{ value: MeetRoomStatus.CLOSED, label: 'ROOMS.LIST.STATUS_CLOSED' }
	];

	// Room name match mode options
	nameMatchModeOptions: { value: TextMatchMode; label: string; icon: RoomsMaterialSymbol }[] = [
		{ value: TextMatchMode.PREFIX, label: 'ROOMS.LIST.MATCH_MODE_STARTS_WITH', icon: 'first_page' },
		{ value: TextMatchMode.PARTIAL, label: 'ROOMS.LIST.MATCH_MODE_CONTAINS', icon: 'more_horiz' },
		{ value: TextMatchMode.EXACT, label: 'ROOMS.LIST.MATCH_MODE_EXACT', icon: 'format_quote' },
		{ value: TextMatchMode.REGEX, label: 'ROOMS.LIST.MATCH_MODE_REGEX', icon: 'code' }
	];

	// Currently selected match mode option (drives the search-box trigger button)
	currentMatchMode = computed(
		() =>
			this.nameMatchModeOptions.find((o) => o.value === this.filterState().nameMatchMode) ??
			this.nameMatchModeOptions[0]
	);

	// Active filters shown as removable chips (excludes search text and match-mode/case modifiers).
	// Reads the applied snapshot so chips only appear once the filter is actually in effect.
	activeFilterChips = computed(() => {
		const f = this.appliedFilterState();
		const chips: { key: string; label: string }[] = [];

		if (f.statusFilter) {
			const opt = this.statusOptions.find((o) => o.value === f.statusFilter);
			const statusLabel = opt ? this.translateService.translate(opt.label) : f.statusFilter;
			chips.push({
				key: 'statusFilter',
				label: `${this.translateService.translate('ROOMS.LIST.CHIP_STATUS_PREFIX')}${statusLabel}`
			});
		}

		if (f.ownerFilter)
			chips.push({
				key: 'ownerFilter',
				label: `${this.translateService.translate('ROOMS.LIST.CHIP_OWNER_PREFIX')}${f.ownerFilter}`
			});

		if (f.memberFilter)
			chips.push({
				key: 'memberFilter',
				label: `${this.translateService.translate('ROOMS.LIST.CHIP_MEMBER_PREFIX')}${f.memberFilter}`
			});

		if (f.showOwnedRooms)
			chips.push({ key: 'showOwnedRooms', label: this.translateService.translate('ROOMS.LIST.CREATED_BY_ME') });

		if (f.showMemberRooms)
			chips.push({ key: 'showMemberRooms', label: this.translateService.translate('ROOMS.LIST.IM_A_MEMBER_OF') });

		if (f.showUserAccessRooms) {
			chips.push({
				key: 'showUserAccessRooms',
				label: this.translateService.translate('ROOMS.LIST.OPEN_TO_ALL_USERS')
			});
		}

		return chips;
	});

	// Expose TextMatchMode for template
	protected readonly TextMatchMode = TextMatchMode;

	// Make RoomUiUtils available in template
	protected readonly RoomUiUtils = RoomUiUtils;
	protected readonly MeetUserRole = MeetUserRole;

	ngOnInit() {
		this.setupFilters();
	}

	// ===== INITIALIZATION METHODS =====

	private applyFilters(filters: RoomTableFilter) {
		this.filtersForm.patchValue(filters, { emitEvent: false });
		const snapshot = this.filtersForm.getRawValue();
		this.filterState.set(snapshot);
		this.appliedFilterState.set(snapshot);
		this.currentSortField.set(filters.sortField);
		this.currentSortOrder.set(filters.sortOrder);
	}

	private setupFilters() {
		// Keep the reactive snapshot in sync with any form change
		this.filtersForm.valueChanges
			.pipe(takeUntilDestroyed(this.destroyRef))
			.subscribe(() => this.filterState.set(this.filtersForm.getRawValue()));

		const {
			nameFilter,
			nameMatchMode,
			nameCaseInsensitive,
			statusFilter,
			ownerFilter,
			memberFilter,
			showOwnedRooms,
			showMemberRooms,
			showUserAccessRooms
		} = this.filtersForm.controls;

		// Emit only when text field is cleared
		merge(nameFilter.valueChanges, ownerFilter.valueChanges, memberFilter.valueChanges)
			.pipe(takeUntilDestroyed(this.destroyRef))
			.subscribe((value) => {
				if (!value) this.emitFilterChange();
			});

		// Emit immediately on any option/select change
		merge(
			nameMatchMode.valueChanges,
			nameCaseInsensitive.valueChanges,
			statusFilter.valueChanges,
			showOwnedRooms.valueChanges,
			showMemberRooms.valueChanges,
			showUserAccessRooms.valueChanges
		)
			.pipe(takeUntilDestroyed(this.destroyRef))
			.subscribe(() => this.emitFilterChange());
	}

	// ===== SELECTION METHODS =====

	canSelectRoom(room: MeetRoom): boolean {
		return this.RoomUiUtils.canManageRoom(room, this.currentUserId(), this.currentUserRole());
	}

	// ===== ACTION METHODS =====

	createRoom() {
		this.roomAction.emit({ rooms: [], action: 'create' });
	}

	accessRoom(room: MeetRoom) {
		this.roomAction.emit({ rooms: [room], action: 'access' });
	}

	copyRoomId(room: MeetRoom) {
		this.clipboard.copy(room.roomId);
		this.notificationService.showMessage(this.translateService.translate('ROOMS.COMMON.ROOM_ID_COPIED'));
	}

	editRoom(room: MeetRoom) {
		this.roomAction.emit({ rooms: [room], action: 'edit' });
	}

	shareLink(room: MeetRoom) {
		this.roomAction.emit({ rooms: [room], action: 'shareLink' });
	}

	toggleRoomStatus(room: MeetRoom) {
		if (room.status !== MeetRoomStatus.CLOSED) {
			this.roomAction.emit({ rooms: [room], action: 'close' });
		} else {
			this.roomAction.emit({ rooms: [room], action: 'reopen' });
		}
	}

	deleteRoom(room: MeetRoom) {
		this.roomAction.emit({ rooms: [room], action: 'delete' });
	}

	bulkDeleteSelected() {
		const selectedRooms = this.selection.selected();

		if (selectedRooms.length > 0) {
			this.roomAction.emit({ rooms: selectedRooms, action: 'bulkDelete' });
		}
	}

	loadMoreRooms() {
		this.loadMore.emit(this.buildFilterSnapshot());
	}

	refreshRooms() {
		this.refresh.emit(this.buildFilterSnapshot());
	}

	onSortChange(sortState: Sort) {
		this.currentSortField.set(sortState.active as MeetRoomSortField);
		this.currentSortOrder.set(sortState.direction as SortOrder);
		this.emitFilterChange();
	}

	// ===== FILTER METHODS =====

	triggerSearch() {
		this.emitFilterChange();
	}

	toggleFilterPanel() {
		this.showFilterPanel.update((open) => !open);
	}

	private buildFilterSnapshot(): RoomTableFilter {
		return {
			...this.filtersForm.getRawValue(),
			sortField: this.currentSortField(),
			sortOrder: this.currentSortOrder()
		};
	}

	private emitFilterChange() {
		const snapshot = this.buildFilterSnapshot();
		this.appliedFilterState.set(snapshot);
		this.filterChange.emit(snapshot);
	}

	clearFilters() {
		this.filtersForm.reset(
			{
				nameFilter: '',
				// Preserve search modifiers — they are not part of "filters"
				nameMatchMode: this.controls.nameMatchMode.value,
				nameCaseInsensitive: this.controls.nameCaseInsensitive.value,
				statusFilter: '',
				ownerFilter: '',
				memberFilter: '',
				showOwnedRooms: false,
				showMemberRooms: false,
				showUserAccessRooms: false
			},
			{ emitEvent: false }
		);
		this.filterState.set(this.filtersForm.getRawValue());
		this.emitFilterChange();
	}
}
