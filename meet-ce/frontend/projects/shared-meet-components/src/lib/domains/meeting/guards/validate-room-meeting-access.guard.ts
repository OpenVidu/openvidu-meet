import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivateFn, RouterStateSnapshot } from '@angular/router';
import { NavigationService } from '../../../shared/services/navigation.service';
import { MeetingEntryService } from '../services/meeting-entry.service';

/**
 * Guard to validate access to a meeting room by generating a room member token.
 * The meeting page downloads meanwhile, and the room read starts as soon as the access is granted: the router reuses
 * the same module once the guard lets it in.
 */
export const validateRoomMeetingAccessGuard: CanActivateFn = async (
	route: ActivatedRouteSnapshot,
	_state: RouterStateSnapshot
) => {
	const meetingEntry = inject(MeetingEntryService);
	const navigationService = inject(NavigationService);

	startLoadingPage(route);
	const result = await meetingEntry.validateAccess();

	if (result.allowed) {
		return true;
	}

	return navigationService.redirectToErrorPage(result.reason!);
};

const startLoadingPage = (route: ActivatedRouteSnapshot): void => {
	Promise.resolve(route.routeConfig?.loadComponent?.()).catch(() => undefined);
};
