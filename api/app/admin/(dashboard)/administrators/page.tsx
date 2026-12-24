import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";

import { AddStaffForm } from "@/components/admin/administrators/add-staff-form";
import { PromoteFamilyForm } from "@/components/admin/administrators/promote-family-form";
import { PageContainer, PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { SearchBox } from "@/components/admin/search-box";
import { StatusBadge } from "@/components/admin/participants/participant-table";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableScroll,
} from "@/components/ui/table";
import { buildPagination } from "@/lib/api/response";
import { requirePrincipal } from "@/lib/auth/session";
import { listStaff } from "@/lib/services/admins";
import { StaffAccessControl } from "@/components/admin/administrators/staff-access-control";
import { StaffRowActions } from "@/components/admin/administrators/staff-row-actions";
import { ROLE_LABELS } from "@/lib/permissions/roles";
import { formatDate, formatNumber, formatRelative } from "@/lib/utils/format";
import { staffListQuerySchema } from "@/lib/validation/admin";

export const metadata: Metadata = { title: "Administrators" };

/**
 * Staff accounts. Reachable only by a super administrator — the layout's
 * navigation hides it and the API rejects everyone else.
 */
export default async function AdministratorsPage(
  props: PageProps<"/admin/administrators">,
) {
  const searchParams = await props.searchParams;
  const parsed = staffListQuerySchema.safeParse(searchParams);
  const query = parsed.success ? parsed.data : staffListQuerySchema.parse({});
  const principal = await requirePrincipal();

  const { items, total } = await listStaff({
    role: query.role,
    status: query.status,
    search: query.search,
    skip: (query.page - 1) * query.pageSize,
    take: query.pageSize,
  });

  const pagination = buildPagination(query.page, query.pageSize, total);

  return (
    <PageContainer>
      <PageHeader
        title="Administrators"
        description="Staff accounts and their roles"
      />

      <div className="mb-6">
        <div className="flex flex-wrap gap-2">
          <AddStaffForm />
          <PromoteFamilyForm />
        </div>
        <p className="text-ink-muted mt-3 text-xs leading-relaxed">
          A new staff account starts with a temporary password you hand over. They
          choose their own the first time they sign in and can change it any time
          from Your account. If they forget it, use Reset password next to their
          name. Deactivating an account ends its sessions immediately but keeps its
          history.
        </p>
      </div>

      <Card>
        <div className="border-line border-b p-4">
          <SearchBox placeholder="Search by name or email" />
        </div>

        {items.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title={query.search ? "No accounts match your search" : "No staff accounts"}
            description={
              query.search
                ? "Try a different search term."
                : "Add a staff account to get started."
            }
          />
        ) : (
          <>
            <TableScroll label="Staff accounts">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Access</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead className="text-right">Study access</TableHead>
                    <TableHead>Last sign-in</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((staff) => (
                    <TableRow key={staff.id}>
                      <TableCell className="font-medium">{staff.name}</TableCell>
                      <TableCell className="text-ink-muted max-w-56 truncate">
                        {staff.email}
                        {!staff.emailVerified ? (
                          <Badge tone="warning" className="ml-2">
                            Unverified
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {/* ADMIN is the only staff role now — one badge tone. */}
                        <Badge tone="primary">{ROLE_LABELS[staff.role]}</Badge>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={staff.status} />
                      </TableCell>
                      <TableCell>
                        <StaffAccessControl
                          staffId={staff.id}
                          capabilities={staff.adminUser?.capabilities ?? []}
                        />
                      </TableCell>
                      <TableCell className="text-ink-muted max-w-40 truncate">
                        {staff.adminUser?.department ?? "—"}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {formatNumber(staff._count.studyAccess)}
                      </TableCell>
                      <TableCell className="text-ink-muted whitespace-nowrap">
                        {staff.lastLoginAt ? formatRelative(staff.lastLoginAt) : "Never"}
                      </TableCell>
                      <TableCell className="text-ink-muted whitespace-nowrap">
                        {formatDate(staff.createdAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <StaffRowActions
                          staffId={staff.id}
                          status={staff.status}
                          isSelf={staff.id === principal.userId}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>

            <div className="border-line border-t px-4 py-3">
              <Pagination pagination={pagination} />
            </div>
          </>
        )}
      </Card>
    </PageContainer>
  );
}
