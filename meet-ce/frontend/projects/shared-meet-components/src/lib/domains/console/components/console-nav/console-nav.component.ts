import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, inject, input, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatSidenav, MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterModule } from '@angular/router';
import { map } from 'rxjs';
import { LanguageSelectorComponent } from '../../../../shared/components/language-selector/language-selector.component';
import { ConsoleNavLink } from '../../../../shared/models/sidenav.model';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { AppContextService } from '../../../../shared/services/app-context.service';
import { ThemeService } from '../../../../shared/services/theme.service';

@Component({
	selector: 'ov-console-nav',
	imports: [
		MatToolbarModule,
		MatListModule,
		MatButtonModule,
		MatIconModule,
		MatSidenavModule,
		MatTooltipModule,
		RouterModule,
		LanguageSelectorComponent,
		TranslatePipe
	],
	templateUrl: './console-nav.component.html',
	styleUrl: './console-nav.component.scss'
})
export class ConsoleNavComponent {
	private appCtxService = inject(AppContextService);
	private themeService = inject(ThemeService);

	readonly sidenav = viewChild.required(MatSidenav);
	readonly isMobile = toSignal(
		inject(BreakpointObserver)
			.observe('(max-width: 767.98px)')
			.pipe(map(({ matches }) => matches)),
		{ requireSync: true }
	);
	isSideMenuCollapsed = signal(false);
	readonly version = `v${this.appCtxService.version()} (${this.appCtxService.edition()})`;

	readonly isDarkMode = this.themeService.isDark;

	navLinks = input<ConsoleNavLink[]>([]);
	onLogoutClicked = output<void>();

	async toggleSideMenu() {
		if (this.isMobile()) {
			this.isSideMenuCollapsed.set(false);
			await this.sidenav().toggle();
		} else {
			this.isSideMenuCollapsed.set(!this.isSideMenuCollapsed());
			await this.sidenav().open();
		}
	}

	async closeOnMobile() {
		if (this.isMobile()) {
			await this.sidenav().close();
		}
	}

	toggleTheme() {
		this.themeService.toggleTheme();
	}
}
