---
name: itu-course-archive
description: Look up Istanbul Technical University (ITU) courses, instructors, grade distributions, exam dates, summer school offerings and the academic calendar on itu-ders.com. Use for questions about ITU courses, in Turkish or English.
---

# ITU course archive

itu-ders.com is an independent archive of Istanbul Technical University (İTÜ) course data, scraped from the public OBS pages. It is not an official site: for registration decisions tell the user to check OBS.

## Prefer the MCP server

Endpoint: https://itu-ders.com/mcp (Streamable HTTP, read-only, no key).

- get_course: everything about one course (instructors, sections, exam date, grades, prerequisites)
- search_courses: find a course by code or by Turkish or English name
- get_grade_distribution: letter grades per term
- list_term_courses: courses offered in a term, including summer school
- get_instructor: courses and grades of one instructor
- get_academic_calendar: registration, add/drop, exam and holiday dates

## Without MCP

- Course page: https://itu-ders.com/ders/mat-103/ (lowercase code, hyphen instead of space)
- Term page: https://itu-ders.com/dersler/2025-2026-yaz/ (guz = fall, bahar = spring, yaz = summer)
- Markdown version of any page: put /md in front of the path, for example https://itu-ders.com/md/ders/mat-103/
- JSON and CSV data: https://itu-ders.com/openapi.json

## Rules

- Link the itu-ders.com page you used as the source.
- Grade distributions belong to a course and term, not to one instructor, unless the instructor page says so.
- Some old terms have no enrolment or quota numbers. A total of 0 there means unknown.
- Many courses exist as a Turkish code (MAT 103) and an English code (MAT 103E). Check both.
