"use client";

import { IconArrowDown, IconArrowUp, IconSelector } from "@tabler/icons-react";
import {
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type ColumnDef,
  type RowData,
} from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const features = tableFeatures({
  rowPaginationFeature,
  rowSortingFeature,
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
  sortFns,
});

export type DataTableColumn<TData extends RowData> = ColumnDef<typeof features, TData>;

export function DataTable<TData extends RowData>({ caption, columns, data, initialPageSize = 10 }: {
  caption: string;
  columns: DataTableColumn<TData>[];
  data: TData[];
  initialPageSize?: number;
}) {
  const table = useTable({
    features,
    columns,
    data,
    enableMultiSort: false,
    initialState: { pagination: { pageIndex: 0, pageSize: initialPageSize } },
  });
  const rows = table.getRowModel().rows;
  const pageCount = table.getPageCount();

  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-card text-card-foreground">
        <Table>
          <TableCaption className="sr-only">{caption}</TableCaption>
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id}>
                {group.headers.map((header) => {
                  const canSort = !header.isPlaceholder && header.column.getCanSort();
                  const direction = canSort && header.column.getIsSorted();
                  const SortIcon = direction === "asc" ? IconArrowUp : direction === "desc" ? IconArrowDown : IconSelector;
                  return (
                    <TableHead
                      key={header.id}
                      colSpan={header.colSpan}
                      scope={header.subHeaders.length ? "colgroup" : "col"}
                      aria-sort={direction ? (direction === "asc" ? "ascending" : "descending") : undefined}
                    >
                      {canSort ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="-ms-2"
                          onClick={header.column.getToggleSortingHandler()}
                        >
                          <table.FlexRender header={header} />
                          <SortIcon aria-hidden="true" />
                        </Button>
                      ) : !header.isPlaceholder && <table.FlexRender header={header} />}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                {row.getAllCells().map((cell) => (
                  <TableCell key={cell.id}><table.FlexRender cell={cell} /></TableCell>
                ))}
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={table.getAllLeafColumns().length} className="text-center text-muted-foreground">
                  No results.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {pageCount > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm text-muted-foreground">
            Page {table.state.pagination.pageIndex + 1} of {pageCount}
          </p>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>
              Previous
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
