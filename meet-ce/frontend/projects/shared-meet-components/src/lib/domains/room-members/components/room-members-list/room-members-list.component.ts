import { DatePipe } from '@angular/common';
import { Component, computed, DestroyRef, inject, input, OnInit, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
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
	MeetRoomMember,
	MeetRoomMemberRole,
	MeetRoomMemberSortField,
	MeetRoomMemberType,
	SortOrder,
	TextMatchMode
} from '@openvidu-meet/typings';
import { merge } from 'rxjs';
import { ListFilterControls } from '../../../../shared/models/list-filter-controls';
import { ListSelection } from '../../../../shared/models/list-selection';
import { SelectionBarComponent } from '../../../../shared/components/selection-bar/selection-bar.component';
import { SkeletonRowsComponent } from '../../../../shared/components/skeleton-rows/skeleton-rows.component';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { RoomMemberUiUtils } from '../../utils/ui';
import { RoomMembersMaterialSymbol } from '../../icons/room-members-material-symbols';

export interface MemberTableAction {
	members: MeetRoomMember[];
	action: 'addMember' | 'edit' | 'copyLink' | 'regenerateLink' | 'delete' | 'bulkDelete';
}

export interface MemberTableFilter {
	nameFilter: string;
	nameMatchMode: TextMatchMode;
	nameCaseInsensitive: boolean;
	baseRole: MeetRoomMemberRole | '';
	type: MeetRoomMemberType | '';
	sortField: MeetRoomMemberSortField;
	sortOrder: SortOrder;
}

/**
 * Reusable component for displaying a list of room members with filtering, selection, and bulk operations.
 *
 * Features:
 * - Display room members in a Material Design table
 * - Filter by member name
 * - Multi-selection for bulk operations
 * - Individual member actions (copy link, regenerate link, edit, delete)
 * - Responsive design with mobile optimization
 *
 * @example
 * ```html
 * <ov-room-members-lists
 *   [members]="members"
 *   [loading]="isLoading"
 *   [showFilters]="true"
 *   [showSelection]="true"
 *   (memberAction)="handleMemberAction($event)"
 *   (filterChange)="handleFilterChange($event)"
 *   (refresh)="refreshMembers()">
 * </ov-room-members-lists>
 * ```
 */
@Component({
	selector: 'ov-room-members-list',
	imports: [
		ReactiveFormsModule,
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
		MatSortModule,
		RouterModule,
		DatePipe,
		SelectionBarComponent,
		SkeletonRowsComponent,
		TranslatePipe
	],
	templateUrl: './room-members-list.component.html',
	styleUrl: './room-members-list.component.scss',
	host: {
		'[class.has-selections]': 'selection.count() > 0'
	}
})
export class RoomMembersListsComponent implements OnInit {
	private destroyRef = inject(DestroyRef);
	private readonly translateService = inject(TranslateService);

	members = input<MeetRoomMember[]>([]);
	showSearchBox = input(true);
	showFilters = input(true);
	showSelection = input(true);
	showLoadMore = input(false);
	loading = input(false);
	canViewUserProfiles = input(true);
	initialFilters = input<MemberTableFilter>({
		nameFilter: '',
		nameMatchMode: TextMatchMode.PREFIX,
		nameCaseInsensitive: false,
		baseRole: '',
		type: '',
		sortField: 'membershipDate',
		sortOrder: SortOrder.DESC
	});

	// Output events
	readonly memberAction = output<MemberTableAction>();
	readonly filterChange = output<MemberTableFilter>();
	readonly loadMore = output<MemberTableFilter>();
	readonly refresh = output<MemberTableFilter>();

	// Filter controls
	filtersForm = new FormGroup({
		nameFilter: new FormControl<string>('', { nonNullable: true }),
		nameMatchMode: new FormControl<TextMatchMode>(TextMatchMode.PREFIX, { nonNullable: true }),
		nameCaseInsensitive: new FormControl<boolean>(false, { nonNullable: true }),
		baseRole: new FormControl<MeetRoomMemberRole | ''>('', { nonNullable: true }),
		type: new FormControl<MeetRoomMemberType | ''>('', { nonNullable: true })
	});

	filterControls = new ListFilterControls(this.filtersForm);

	get controls() {
		return this.filtersForm.controls;
	}

	// Pending form snapshot — reflects what's in the input fields right now.
	// Drives transient UI cues (clear-X visibility, search-modifier active states).
	protected filterState = signal(this.filtersForm.getRawValue());

	// Applied filter snapshot — reflects what's actually filtering the table.
	// Updated only when emitFilterChange() fires.
	protected appliedFilterState = signal(this.filtersForm.getRawValue());

	// Reads the applied snapshot so pending free-text input doesn't count as "active".
	hasActiveFilters = computed(() => {
		const f = this.appliedFilterState();
		return !!(f.nameFilter || f.baseRole || f.type);
	});

	// Whether the inline filter panel is expanded
	showFilterPanel = signal(false);

	nameMatchModeOptions: { value: TextMatchMode; label: string; icon: RoomMembersMaterialSymbol }[] = [
		{
			value: TextMatchMode.PREFIX,
			label: this.translateService.translate('ROOM_MEMBERS.LIST.MATCH_MODE_STARTS_WITH'),
			icon: 'first_page'
		},
		{
			value: TextMatchMode.PARTIAL,
			label: this.translateService.translate('ROOM_MEMBERS.LIST.MATCH_MODE_CONTAINS'),
			icon: 'more_horiz'
		},
		{
			value: TextMatchMode.EXACT,
			label: this.translateService.translate('ROOM_MEMBERS.LIST.MATCH_MODE_EXACT'),
			icon: 'format_quote'
		},
		{
			value: TextMatchMode.REGEX,
			label: this.translateService.translate('ROOM_MEMBERS.LIST.MATCH_MODE_REGEX'),
			icon: 'code'
		}
	];

	// Base role filter options ('' means no filter)
	baseRoleOptions: { value: MeetRoomMemberRole | ''; label: string }[] = [
		{ value: '', label: this.translateService.translate('ROOM_MEMBERS.LIST.ROLE_FILTER_ALL') },
		{
			value: MeetRoomMemberRole.MODERATOR,
			label: this.translateService.translate('ROOM_MEMBERS.COMMON.MODERATOR')
		},
		{ value: MeetRoomMemberRole.SPEAKER, label: this.translateService.translate('ROOM_MEMBERS.COMMON.SPEAKER') }
	];

	// Member type filter options ('' means no filter)
	typeOptions: { value: MeetRoomMemberType | ''; label: string }[] = [
		{ value: '', label: this.translateService.translate('ROOM_MEMBERS.LIST.TYPE_FILTER_ALL') },
		{ value: MeetRoomMemberType.USER, label: this.translateService.translate('ROOM_MEMBERS.LIST.TYPE_USER') },
		{
			value: MeetRoomMemberType.IDENTIFIED_GUEST,
			label: this.translateService.translate('ROOM_MEMBERS.LIST.TYPE_IDENTIFIED_GUEST')
		}
	];

	// Active filters shown as removable chips. Reads the applied snapshot.
	activeFilterChips = computed(() => {
		const f = this.appliedFilterState();
		const chips: { key: string; label: string }[] = [];

		if (f.baseRole) {
			const opt = this.baseRoleOptions.find((o) => o.value === f.baseRole);
			chips.push({
				key: 'baseRole',
				label: `${this.translateService.translate('ROOM_MEMBERS.LIST.ROLE_CHIP_PREFIX')}${opt?.label ?? f.baseRole}`
			});
		}

		if (f.type) {
			const opt = this.typeOptions.find((o) => o.value === f.type);
			chips.push({
				key: 'type',
				label: `${this.translateService.translate('ROOM_MEMBERS.LIST.TYPE_CHIP_PREFIX')}${opt?.label ?? f.type}`
			});
		}

		return chips;
	});

	// Currently selected match mode option (drives the search-box trigger button)
	currentMatchMode = computed(
		() =>
			this.nameMatchModeOptions.find((o) => o.value === this.filterState().nameMatchMode) ??
			this.nameMatchModeOptions[0]
	);

	// Expose TextMatchMode for template
	protected readonly TextMatchMode = TextMatchMode;

	// Sort state
	currentSortField = signal<MeetRoomMemberSortField>('membershipDate');
	currentSortOrder = signal<SortOrder>(SortOrder.DESC);

	showEmptyFilterMessage = computed(() => this.members().length === 0 && this.hasActiveFilters());

	selection = new ListSelection({
		items: this.members,
		idOf: (member) => member.memberId
	});

	// Table configuration
	displayedColumns = computed(() => {
		const columns = ['name', 'role', 'memberType', 'membershipDate', 'actions'];
		return this.showSelection() ? ['select', ...columns] : columns;
	});

	protected readonly RoomMemberUiUtils = RoomMemberUiUtils;

	ngOnInit() {
		this.setupFilters();
	}

	// ===== INITIALIZATION METHODS =====

	private setupFilters() {
		const filters = this.initialFilters();
		this.filtersForm.patchValue(filters, { emitEvent: false });
		const initialSnapshot = this.filtersForm.getRawValue();
		this.filterState.set(initialSnapshot);
		this.appliedFilterState.set(initialSnapshot);
		this.currentSortField.set(filters.sortField);
		this.currentSortOrder.set(filters.sortOrder);

		// Keep the reactive snapshot in sync with any form change
		this.filtersForm.valueChanges
			.pipe(takeUntilDestroyed(this.destroyRef))
			.subscribe(() => this.filterState.set(this.filtersForm.getRawValue()));

		const { nameFilter, nameMatchMode, nameCaseInsensitive, baseRole, type } = this.controls;

		// Emit only when text field is cleared
		nameFilter.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((value) => {
			if (!value) this.emitFilterChange();
		});

		// Emit immediately on any option change
		merge(nameMatchMode.valueChanges, nameCaseInsensitive.valueChanges, baseRole.valueChanges, type.valueChanges)
			.pipe(takeUntilDestroyed(this.destroyRef))
			.subscribe(() => this.emitFilterChange());
	}

	// ===== ACTION METHODS =====

	addMember() {
		this.memberAction.emit({ members: [], action: 'addMember' });
	}

	copyMemberLink(member: MeetRoomMember) {
		this.memberAction.emit({ members: [member], action: 'copyLink' });
	}

	editMember(member: MeetRoomMember) {
		this.memberAction.emit({ members: [member], action: 'edit' });
	}

	regenerateMemberLink(member: MeetRoomMember) {
		this.memberAction.emit({ members: [member], action: 'regenerateLink' });
	}

	deleteMember(member: MeetRoomMember) {
		this.memberAction.emit({ members: [member], action: 'delete' });
	}

	bulkDeleteSelected() {
		const selectedMembers = this.selection.selected();

		if (selectedMembers.length > 0) {
			this.memberAction.emit({ members: selectedMembers, action: 'bulkDelete' });
		}
	}

	loadMoreMembers() {
		this.loadMore.emit(this.buildFilterSnapshot());
	}

	refreshMembers() {
		this.refresh.emit(this.buildFilterSnapshot());
	}

	onSortChange(sortState: Sort) {
		this.currentSortField.set(sortState.active as MeetRoomMemberSortField);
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

	private buildFilterSnapshot(): MemberTableFilter {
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
				baseRole: '',
				type: ''
			},
			{ emitEvent: false }
		);
		this.filterState.set(this.filtersForm.getRawValue());
		this.emitFilterChange();
	}
}
