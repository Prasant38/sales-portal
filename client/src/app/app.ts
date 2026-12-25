import { Component, effect, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatToolbarModule } from '@angular/material/toolbar';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth.service';
import { ChangePasswordDialog } from './features/login/change-password-dialog';
import { YearService } from './core/year.service';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet, RouterLink, RouterLinkActive, MatToolbarModule, MatIconModule, MatButtonModule,
    MatSelectModule, MatFormFieldModule, MatMenuModule, MatDividerModule
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  protected readonly years = inject(YearService);
  protected readonly auth = inject(AuthService);
  private dialog = inject(MatDialog);

  constructor() {
    // Load the list of years whenever a user signs in
    effect(() => {
      if (this.auth.isLoggedIn()) this.years.refresh();
    });
  }

  protected logout(): void {
    this.dialog.closeAll();
    this.auth.logout();
  }

  protected changePassword(): void {
    this.dialog.open(ChangePasswordDialog, { width: '420px' });
  }
}
