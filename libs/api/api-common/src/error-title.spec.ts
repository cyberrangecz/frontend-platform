import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { PortalConfig } from '@crczp/utils';
import { Observable, Subject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { SplitEntityCache } from './cache/split-entity-cache';
import {
    CRCZPHttpService,
    ERROR_TITLE,
    errorScopeInterceptor,
    SILENT_REQUEST,
    withErrorTitle,
    withoutErrorDialog,
} from './crczp-http.service';

function configure(): { http: CRCZPHttpService; backend: HttpTestingController } {
    TestBed.configureTestingModule({
        providers: [
            provideHttpClient(withInterceptors([errorScopeInterceptor])),
            provideHttpClientTesting(),
            { provide: PortalConfig, useValue: { version: 'test' } },
            { provide: SplitEntityCache, useValue: {} },
        ],
    });
    return { http: TestBed.inject(CRCZPHttpService), backend: TestBed.inject(HttpTestingController) };
}

describe('Error title of a request', () => {
    it('is carried by a request subscribed inside the scope', () => {
        const { http, backend } = configure();

        http.delete('/runs/1', 'Delete run').execute().pipe(withErrorTitle('Deleting training run')).subscribe();

        expect(backend.expectOne('/runs/1').request.context.get(ERROR_TITLE)).toBe('Deleting training run');
    });

    it('is carried by a request with a body', () => {
        const { http, backend } = configure();

        http.post('/runs', 'Create run').withBody({}).execute().pipe(withErrorTitle('Creating run')).subscribe();

        expect(backend.expectOne('/runs').request.context.get(ERROR_TITLE)).toBe('Creating run');
    });

    it('is absent from a request subscribed outside the scope', () => {
        const { http, backend } = configure();

        http.get('/runs', 'Fetch runs').execute().subscribe();

        expect(backend.expectOne('/runs').request.context.get(ERROR_TITLE)).toBeNull();
    });

    it('does not reach a request issued after the scope has ended', () => {
        const { http, backend } = configure();
        const follow$: Observable<unknown> = http.get('/runs', 'Fetch runs').execute();
        const trigger$ = new Subject<void>();
        trigger$.pipe(withErrorTitle('Deleting training run')).subscribe(() => follow$.subscribe());

        trigger$.next();

        expect(backend.expectOne('/runs').request.context.get(ERROR_TITLE)).toBeNull();
    });

    it('is carried by a request issued through the raw HttpClient', () => {
        const { http, backend } = configure();

        http.raw.get('/raw').pipe(withErrorTitle('Raw action')).subscribe();

        expect(backend.expectOne('/raw').request.context.get(ERROR_TITLE)).toBe('Raw action');
    });

    it('marks a request silent inside a silent scope only', () => {
        const { http, backend } = configure();

        http.get('/quiet', 'Fetch quiet').execute().pipe(withoutErrorDialog()).subscribe();
        http.get('/loud', 'Fetch loud').execute().subscribe();

        expect(backend.expectOne('/quiet').request.context.get(SILENT_REQUEST)).toBe(true);
        expect(backend.expectOne('/loud').request.context.get(SILENT_REQUEST)).toBe(false);
    });

    it('restores the title of the enclosing scope', () => {
        const { http, backend } = configure();

        const inner$ = http.get('/inner', 'Fetch inner').execute().pipe(withErrorTitle('Inner'));
        const outer$ = new Observable<void>((subscriber) => {
            inner$.subscribe();
            http.get('/outer', 'Fetch outer').execute().subscribe();
            subscriber.complete();
        }).pipe(withErrorTitle('Outer'));
        outer$.subscribe();

        expect(backend.expectOne('/inner').request.context.get(ERROR_TITLE)).toBe('Inner');
        expect(backend.expectOne('/outer').request.context.get(ERROR_TITLE)).toBe('Outer');
    });
});
