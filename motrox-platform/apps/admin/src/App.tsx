import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Refine } from '@refinedev/core';
import { dataProvider } from '@refinedev/supabase';
import routerProvider from '@refinedev/react-router';
import { supabase } from './lib/supabase';
import { accessControlProvider, authProvider } from './providers/auth';
import { Activity } from './pages/Activity';
import { Blog } from './pages/Blog';
import { BlogEditor } from './pages/BlogEditor';
import { Content } from './pages/Content';
import { Export } from './pages/Export';
import { Dashboard } from './pages/Dashboard';
import { Gallery } from './pages/Gallery';
import { Integrations } from './pages/Integrations';
import { IntegrationsGuide } from './pages/IntegrationsGuide';
import { LeadDetail } from './pages/LeadDetail';
import { Media } from './pages/Media';
import { PageEditor } from './pages/PageEditor';
import { Pages } from './pages/Pages';
import { Shared } from './pages/Shared';
import { VisualEditor } from './pages/VisualEditor';
import { Leads } from './pages/Leads';
import { Login } from './pages/Login';
import { MfaChallenge } from './pages/MfaChallenge';
import { MfaEnroll } from './pages/MfaEnroll';
import { NoAccess } from './pages/NoAccess';
import { Requests } from './pages/Requests';
import { MetaPixel } from './pages/MetaPixel';
import { GoogleAnalytics } from './pages/GoogleAnalytics';
import { Reviews } from './pages/Reviews';
import { SiteSettings } from './pages/SiteSettings';
import { SetPassword } from './pages/SetPassword';
import { System } from './pages/System';
import { Team } from './pages/Team';
import { Taps } from './pages/Taps';
import { Unfinished } from './pages/Unfinished';

export default function App() {
  return (
    <BrowserRouter>
      <Refine
        dataProvider={dataProvider(supabase)}
        authProvider={authProvider}
        accessControlProvider={accessControlProvider}
        routerProvider={routerProvider}
        resources={[{ name: 'leads' }, { name: 'staff' }, { name: 'audit_logs' }]}
        options={{ disableTelemetry: true, syncWithLocation: true }}
      >
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/login" element={<Login />} />
          <Route path="/set-password" element={<SetPassword />} />
          <Route path="/mfa" element={<MfaChallenge />} />
          <Route path="/mfa/enroll" element={<MfaEnroll />} />
          <Route path="/no-access" element={<NoAccess />} />
          <Route path="/leads" element={<Leads />} />
          <Route path="/leads/:id" element={<LeadDetail />} />
          <Route path="/unfinished" element={<Unfinished />} />
          <Route path="/taps" element={<Taps />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/content" element={<Content />} />
          <Route path="/content/site" element={<SiteSettings />} />
          <Route path="/content/pages" element={<Pages />} />
          <Route path="/content/pages/*" element={<PageEditor />} />
          <Route path="/content/edit/*" element={<VisualEditor />} />
          <Route path="/content/shared" element={<Shared />} />
          <Route path="/content/media" element={<Media />} />
          <Route path="/content/gallery" element={<Gallery />} />
          <Route path="/content/blog" element={<Blog />} />
          <Route path="/content/reviews" element={<Reviews />} />
          <Route path="/content/meta-pixel" element={<MetaPixel />} />
          <Route path="/content/google-analytics" element={<GoogleAnalytics />} />
          <Route path="/content/blog/:id" element={<BlogEditor />} />
          <Route path="/requests" element={<Requests />} />
          <Route path="/integrations" element={<Integrations />} />
          <Route path="/integrations/guide" element={<IntegrationsGuide />} />
          <Route path="/team" element={<Team />} />
          <Route path="/system" element={<System />} />
          <Route path="/export" element={<Export />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Refine>
    </BrowserRouter>
  );
}
