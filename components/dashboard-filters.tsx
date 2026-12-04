import { Button } from "@astryxdesign/core/Button";
import { Field } from "@astryxdesign/core/Field";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { DashboardIcon } from "./dashboard-icon";
import Form from "next/form";
import type { Filters } from "../lib/usage";

export function DashboardFilters({
  filters, services, query, error,
}: {
  filters: Filters;
  services: string[];
  query: string;
  error: string;
}) {
  const unknownService = filters.service && !services.includes(filters.service);

  return (
    <section className="filters" aria-label="Dashboard filters">
      <Form action="/" className="filter-form" key={query} scroll={false}>
        <Field label="Service" inputID="filter-service" className="service-field">
          <HStack className="filter-control">
            <select id="filter-service" name="service" defaultValue={filters.service}>
              <option value="">All services</option>
              {unknownService && <option value={filters.service}>{filters.service}</option>}
              {services.map((service) => <option key={service}>{service}</option>)}
            </select>
            <Icon icon="chevronDown" size="sm" />
          </HStack>
        </Field>
        <Field label="From" inputID="filter-from">
          <HStack className="filter-control">
            <input id="filter-from" type="date" name="from" defaultValue={filters.from} />
          </HStack>
        </Field>
        <Field label="To" inputID="filter-to">
          <HStack className="filter-control">
            <input id="filter-to" type="date" name="to" defaultValue={filters.to} />
          </HStack>
        </Field>
        <Field label="Search" inputID="filter-search" className="search-field">
          <HStack className="filter-control search-control">
            <Icon icon="search" size="sm" />
            <input id="filter-search" type="search" name="q" placeholder="Service, region, or date" defaultValue={filters.q} />
          </HStack>
        </Field>
        <HStack className="filter-actions" gap={2}>
          <Button label="Apply filters" type="submit" variant="primary" icon={<DashboardIcon name="SlidersHorizontal" />} />
          {query || error
            ? <Button label="Reset" href="/" variant="ghost" />
            : <Button label="Reset" type="reset" variant="ghost" />}
        </HStack>
      </Form>
      {error && <p className="filter-error" role="alert"><Text type="label" color="inherit">{error}</Text></p>}
    </section>
  );
}
